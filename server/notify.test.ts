import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addEvent, addPlayers, emptyTournament } from "../src/engine/tournament";
import type { NotifySettings } from "../src/shared/api";
import { createApp } from "./app";
import { createUser, markEmailVerified } from "./auth";
import { openDb, type DB } from "./db";
import type { Email, Mailer } from "./mail";
import { normalizePhone, SmsError, type Sms, type SmsSender } from "./sms";
import { addDirector, createTournament, linkPlayer, loadTournament } from "./tournaments";

// Match alerts by email and text: settings, phone confirmation, and what gets sent when.

const TID = "t-notify";
const PW = "test-password-1";

class RecordingMailer implements Mailer {
  name = "outbox" as const;
  sent: Email[] = [];
  async send(m: Email) {
    this.sent.push(m);
  }
}
class RecordingSms implements SmsSender {
  name = "outbox" as const;
  sent: Sms[] = [];
  stopped = new Set<string>();
  async send(m: Sms) {
    if (this.stopped.has(m.to)) throw new SmsError("Twilio refused the text (400, code 21610)", true);
    this.sent.push(m);
  }
  lastCode(to: string) {
    return [...this.sent].reverse().find((m) => m.to === to)?.body.match(/code is (\d{6})/)?.[1] ?? "";
  }
}

let db: DB;
let server: Server;
let base: string;
let mail: RecordingMailer;
let sms: RecordingSms;
const users: Record<string, string> = {};

class Client {
  cookie = "";
  async req(method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  static async as(email: string) {
    const c = new Client();
    const r = await c.req("POST", "/api/auth/login", { email, password: PW });
    expect(r.status, r.json?.error).toBe(200);
    return c;
  }
}
const flush = () => new Promise((r) => setTimeout(r, 30));
const settings = async (c: Client) => (await c.req("GET", "/api/notify")).json.settings as NotifySettings;

beforeAll(async () => {
  db = openDb(":memory:");
  // Four singles players in a round robin, two courts, courts called by hand.
  let s = emptyTournament({ id: TID, name: "Alert Open", venue: "", dates: "", courts: 2 });
  s = addPlayers(s, ["Ann", "Ben", "Cat", "Dan"].map((name, i) => ({ id: `p${i + 1}`, name })));
  s = addEvent(s, { id: "ms", name: "Singles", startsAt: "", format: "rr", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 } }, [["p1"], ["p2"], ["p3"], ["p4"]]);
  s = { ...s, settings: { ...s.settings, autoDispatch: false } };
  createTournament(db, s);
  for (const [i, u] of ["td", "ann", "ben", "cat"].entries()) {
    const user = await createUser(db, `${u}@example.test`, u[0].toUpperCase() + u.slice(1), PW);
    users[u] = user.id;
    if (u === "td") addDirector(db, TID, user.id);
    else linkPlayer(db, TID, `p${i}`, user.id);
  }
  mail = new RecordingMailer();
  sms = new RecordingSms();
  const made = createApp(db, { requireAccount: false, mail, sms, publicUrl: "https://ordinal.example" });
  server = createServer(made.app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server?.close());

describe("phone numbers", () => {
  it("reads US/Canada numbers and international ones with a +", () => {
    expect(normalizePhone("(555) 123-4567")).toBe("+15551234567");
    expect(normalizePhone("1-555-123-4567")).toBe("+15551234567");
    expect(normalizePhone("+44 7700 900123")).toBe("+447700900123");
    expect(normalizePhone("123")).toBeNull();
    expect(normalizePhone("555-0100 call me")).toBeNull();
    expect(normalizePhone("0555123456")).toBeNull();
  });
});

describe("match alert settings", () => {
  it("email alerts need a confirmed email address", async () => {
    const ann = await Client.as("ann@example.test");
    expect((await settings(ann)).email).toMatchObject({ available: true, on: false, verified: false });
    expect((await ann.req("PUT", "/api/notify", { email: true })).status).toBe(400);
    markEmailVerified(db, users.ann);
    const r = await ann.req("PUT", "/api/notify", { email: true });
    expect(r.status).toBe(200);
    expect(r.json.settings.email.on).toBe(true);
  });

  it("texts need consent and a number confirmed with a texted code", async () => {
    const ann = await Client.as("ann@example.test");
    expect((await ann.req("PUT", "/api/notify", { sms: true })).status).toBe(400); // no number yet
    expect((await ann.req("POST", "/api/notify/phone", { phone: "(555) 201-0001" })).status).toBe(400); // no consent
    expect((await ann.req("POST", "/api/notify/phone", { phone: "not a number", consent: true })).status).toBe(400);

    const sent = await ann.req("POST", "/api/notify/phone", { phone: "(555) 201-0001", consent: true });
    expect(sent.status).toBe(200);
    expect(sent.json.settings.sms.pendingPhone).toBe("(555) 201-0001");
    expect(sms.sent.at(-1)!.body).toMatch(/Reply STOP to opt out/);

    expect((await ann.req("POST", "/api/notify/phone/confirm", { code: "000000" })).status).toBe(400);
    const ok = await ann.req("POST", "/api/notify/phone/confirm", { code: sms.lastCode("+15552010001") });
    expect(ok.status).toBe(200);
    expect(ok.json.settings.sms).toMatchObject({ on: true, phone: "(555) 201-0001", pendingPhone: null });
    expect((db.prepare("SELECT sms_consent_at FROM users WHERE id = ?").get(users.ann) as { sms_consent_at: number }).sms_consent_at).toBeGreaterThan(0);
  });

  it("a number can't be on two accounts, and wrong codes run out", async () => {
    const ben = await Client.as("ben@example.test");
    expect((await ben.req("POST", "/api/notify/phone", { phone: "555-201-0001", consent: true })).status).toBe(409);
    await ben.req("POST", "/api/notify/phone", { phone: "555-201-0002", consent: true });
    for (let i = 0; i < 5; i++) await ben.req("POST", "/api/notify/phone/confirm", { code: "999999" });
    expect((await ben.req("POST", "/api/notify/phone/confirm", { code: sms.lastCode("+15552010002") })).status).toBe(429);
  });

  it("needs an account", async () => {
    expect((await new Client().req("GET", "/api/notify")).status).toBe(401);
  });
});

describe("match alerts", () => {
  const act = async (c: Client, action: object) => {
    const r = await c.req("POST", `/api/tournaments/${TID}/actions`, action);
    expect(r.status, r.json?.error).toBe(200);
    await flush();
  };

  it("tells a player when they're called to a court, by email and text, once", async () => {
    const td = await Client.as("td@example.test");
    const s = loadTournament(db, TID)!.state;
    // Ann's first match (team ms-t1 is Ann).
    const { Resolver } = await import("../src/engine/resolve");
    const v = new Resolver(s).allMatches().find((x) => x.status === "ready" && (x.teamA === "ms-t1" || x.teamB === "ms-t1"))!;
    mail.sent = [];
    sms.sent = [];
    await act(td, { type: "assignCourt", matchId: v.def.id, courtId: "c1" });

    const email = mail.sent.find((m) => m.to === "ann@example.test");
    expect(email?.subject).toMatch(/^You're up on Court 1 · Singles #\d+/);
    expect(email?.text).toContain(`https://ordinal.example/t/${TID}/events/ms?match=${v.def.number}`);
    const text = sms.sent.find((m) => m.to === "+15552010001");
    expect(text?.body).toMatch(/^Ordinal: You're up on Court 1/);
    // Ben has no alerts on, so nothing for him.
    expect(mail.sent.some((m) => m.to === "ben@example.test")).toBe(false);

    // Moving to another court re-sends (new court); an unrelated change doesn't.
    mail.sent = [];
    await act(td, { type: "placeOnCourt", matchId: v.def.id, courtId: "c2" });
    expect(mail.sent).toHaveLength(0); // a move keeps the call, players aren't re-alerted
    await act(td, { type: "updateSettings", settings: { restMinutes: 5 } });
    expect(mail.sent).toHaveLength(0);
  });

  it("sends the result and what's next when a match is final", async () => {
    const td = await Client.as("td@example.test");
    const { Resolver } = await import("../src/engine/resolve");
    const s = loadTournament(db, TID)!.state;
    const v = new Resolver(s).allMatches().find((x) => x.status === "called" && (x.teamA === "ms-t1" || x.teamB === "ms-t1"))!;
    mail.sent = [];
    sms.sent = [];
    const annIsA = v.teamA === "ms-t1";
    await act(td, { type: "submitScore", matchId: v.def.id, games: [annIsA ? [11, 6] : [6, 11]] });

    const email = mail.sent.find((m) => m.to === "ann@example.test")!;
    expect(email.subject).toMatch(/^You won 11–6 vs \w+ · Singles #\d+/);
    expect(email.text).toMatch(/Next: Singles #\d+ (vs \w+|, opponent)/);
    const text = sms.sent.find((m) => m.to === "+15552010001")!;
    expect(text.body).toMatch(/^Ordinal: You won 11–6 .* Next: Singles #\d+/);
    // One message per change: no separate "You're up" when the result already says where to go next.
    expect(mail.sent.filter((m) => m.to === "ann@example.test")).toHaveLength(1);
    expect(text.body).toContain("https://ordinal.example/t/");
  });

  it("stops texting a number that replied STOP", async () => {
    const td = await Client.as("td@example.test");
    const { Resolver } = await import("../src/engine/resolve");
    sms.stopped.add("+15552010001");
    const s = loadTournament(db, TID)!.state;
    const v = new Resolver(s).allMatches().find((x) => x.status === "ready" && (x.teamA === "ms-t1" || x.teamB === "ms-t1"));
    expect(v, "Ann should have another match ready").toBeDefined();
    await act(td, { type: "assignCourt", matchId: v!.def.id, courtId: "c1" });
    expect((db.prepare("SELECT notify_sms FROM users WHERE id = ?").get(users.ann) as { notify_sms: number }).notify_sms).toBe(0);
    expect(mail.sent.some((m) => m.to === "ann@example.test" && /You're up/.test(m.subject))).toBe(true); // email still on
  });
});
