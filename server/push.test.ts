import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addEvent, addPlayers, emptyTournament } from "../src/engine/tournament";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { isAllowedPushEndpoint, PushService, vapidKeys, type PushPayload, type PushSender, type PushTarget } from "./push";
import { addDirector, createTournament } from "./tournaments";

// Push notifications for followers, end to end with a fake push service.

const TID = "t-push";
const PW = "test-password-1";

class FakeSender implements PushSender {
  publicKey = "BFakePublicKey";
  sent: { target: PushTarget; payload: PushPayload }[] = [];
  gone = new Set<string>();
  async send(target: PushTarget, payload: PushPayload) {
    if (this.gone.has(target.endpoint)) return "gone" as const;
    this.sent.push({ target, payload });
    return "ok" as const;
  }
}

let db: DB, server: Server, base: string, sender: FakeSender, cookie = "";

const req = async (method: string, path: string, body?: unknown, withCookie = false) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(withCookie && cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set && withCookie) cookie = set.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => null) };
};
const sub = (n: number, host = "fcm.googleapis.com") => ({
  endpoint: `https://${host}/fcm/send/device-${n}`,
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
});

beforeAll(async () => {
  db = openDb(":memory:");
  let s = emptyTournament({ id: TID, name: "Push Open", venue: "", dates: "", courts: 2 });
  s = addPlayers(s, [1, 2, 3, 4].map((i) => ({ id: `p${i}`, name: `Player ${i}` })));
  s = addEvent(s, { id: "e", name: "Doubles", startsAt: "", format: "se", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 } }, [
    ["p1", "p2"],
    ["p3", "p4"],
  ]);
  createTournament(db, { ...s, settings: { ...s.settings, autoDispatch: false } });
  const td = await createUser(db, "td@example.test", "TD", PW);
  addDirector(db, TID, td.id);
  sender = new FakeSender();
  const { app, hub } = createApp(db, { requireAccount: false, push: new PushService(db, sender) });
  server = createServer(app);
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  await req("POST", "/api/auth/login", { email: "td@example.test", password: PW }, true);
});

afterAll(() => server?.close());
beforeEach(() => {
  sender.sent = [];
});

describe("push endpoints", () => {
  it("only accepts known browser push services", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=abc")).toBe(true);
    for (const bad of [
      "http://fcm.googleapis.com/x", // not https
      "https://localhost:8787/api", // our own server
      "https://169.254.169.254/latest", // cloud metadata
      "https://fcm.googleapis.com.evil.example/x", // lookalike
      "https://evilfcm.googleapis.com.example/x",
      "https://fcm.googleapis.com:8443/x", // odd port
      "https://user:pw@fcm.googleapis.com/x",
    ])
      expect(isAllowedPushEndpoint(bad), bad).toBe(false);
  });

  it("subscribes without an account, rejecting bad input", async () => {
    expect((await req("GET", "/api/push/key")).json).toEqual({ ok: true, publicKey: "BFakePublicKey" });
    expect((await req("POST", "/api/push/subscribe", { subscription: sub(1, "evil.example"), tournamentId: TID, players: [], events: [] })).status).toBe(400);
    expect((await req("POST", "/api/push/subscribe", { subscription: sub(1), tournamentId: "nope", players: [], events: [] })).status).toBe(404);
    const ok = await req("POST", "/api/push/subscribe", { subscription: sub(1), tournamentId: TID, players: ["p3", "<script>"], events: ["e"] });
    expect(ok.json).toEqual({ ok: true, players: 1, events: 1 }); // junk ids dropped
  });

  it("vapid keys are generated once and reused", () => {
    const a = vapidKeys(db, {});
    expect(vapidKeys(db, {})).toEqual(a);
    expect(vapidKeys(db, { VAPID_PUBLIC_KEY: "x", VAPID_PRIVATE_KEY: "y" })).toEqual({ publicKey: "x", privateKey: "y" });
  });
});

describe("sending", () => {
  it("pushes only to devices following someone involved, and forgets dead subscriptions", async () => {
    await req("POST", "/api/push/subscribe", { subscription: sub(1), tournamentId: TID, players: ["p3"], events: [] });
    await req("POST", "/api/push/subscribe", { subscription: sub(2), tournamentId: TID, players: ["nobody"], events: [] });
    await req("POST", "/api/push/subscribe", { subscription: sub(3), tournamentId: TID, players: [], events: ["e"] });

    await req("POST", `/api/tournaments/${TID}/actions`, { type: "assignCourt", matchId: "e-m1", courtId: "c1" }, true);
    await new Promise((r) => setTimeout(r, 50));
    expect(sender.sent.map((s) => [s.target.endpoint.slice(-8), s.payload.body])).toEqual([
      ["device-1", "Player 3 is up on Court 1 · Doubles #1"],
      ["device-3", "Doubles has started (#1 on Court 1)"],
    ]);
    expect(sender.sent[0].payload).toMatchObject({ title: "Push Open", url: `/t/${TID}/events/e?match=1` });

    // Device 1 uninstalled the browser: the push service says it's gone
    sender.gone.add(sub(1).endpoint);
    sender.sent = [];
    await req("POST", `/api/tournaments/${TID}/actions`, { type: "submitScore", matchId: "e-m1", games: [[11, 6]] }, true);
    await new Promise((r) => setTimeout(r, 50));
    expect(sender.sent.map((s) => s.payload.body)).toEqual(["Doubles: Player 1 / Player 2 won gold"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?").get(sub(1).endpoint)).toEqual({ n: 0 });
  });

  it("unsubscribe stops pushes", async () => {
    await req("POST", "/api/push/unsubscribe", { endpoint: sub(3).endpoint });
    expect(db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?").get(sub(3).endpoint)).toEqual({ n: 0 });
  });
});

describe("several tournaments", () => {
  it("keeps a separate follow list per tournament for the same device", () => {
    const d = openDb(":memory:");
    createTournament(d, emptyTournament({ id: "a", name: "A", venue: "", dates: "", courts: 1 }));
    createTournament(d, emptyTournament({ id: "b", name: "B", venue: "", dates: "", courts: 1 }));
    const svc = new PushService(d, { publicKey: "k", send: async () => "ok" } as unknown as PushSender);
    svc.subscribe({ subscription: sub(9), tournamentId: "a", players: ["p1"], events: [] }, null);
    svc.subscribe({ subscription: sub(9), tournamentId: "b", players: [], events: ["e1"] }, null);
    const rows = () => d.prepare("SELECT tournament_id, players_json, events_json FROM push_subscriptions ORDER BY tournament_id").all();
    expect(rows()).toEqual([
      { tournament_id: "a", players_json: '["p1"]', events_json: "[]" },
      { tournament_id: "b", players_json: "[]", events_json: '["e1"]' },
    ]);
    // Unfollowing everything in one tournament drops just that row
    svc.subscribe({ subscription: sub(9), tournamentId: "a", players: [], events: [] }, null);
    expect(rows()).toHaveLength(1);
    // The browser unsubscribing removes it everywhere
    svc.unsubscribe(sub(9).endpoint);
    expect(rows()).toHaveLength(0);
  });
});

describe("sign-up alerts", () => {
  /** A separate signed-in browser. */
  const login = async (email: string, name: string) => {
    const u = await createUser(db, email, name, PW);
    db.prepare("UPDATE users SET phone = printf('+1555%07d', rowid) WHERE id = ?").run(u.id); // signing up for events needs a phone
    let c = "";
    const r = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: PW }) });
    c = r.headers.get("set-cookie")!.split(";")[0];
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { "content-type": "application/json", cookie: c }, body: body === undefined ? undefined : JSON.stringify(body) });
      return res.json();
    };
  };
  const R = `/api/tournaments/${TID}/registration`;

  it("tells devices that opted in and follow a registering bracket about new teams and completed teams, and the follow carries over to the drawn bracket", async () => {
    await req("PUT", `${R}/settings`, { open: true, entryFeeCents: 0, refundUntil: null, holdHours: 48 }, true);
    const fmt = { format: "se", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 } };
    const div = await req("POST", `${R}/divisions`, { name: "Mixed 4.0", teamSize: 2, feeCents: 0, maxTeams: 8, startsAt: "", format: fmt }, true);
    expect(div.json.ok, div.json.error).toBe(true);
    const followId = (await req("GET", R)).json.divisions.find((d: { id: string }) => d.id === div.json.id).followId as string;

    // Device 20 follows the division with sign-up alerts on; device 21 follows something else;
    // device 22 follows the division but left sign-up alerts off (the default)
    await req("POST", "/api/push/subscribe", { subscription: sub(20), tournamentId: TID, players: [], events: [followId], signupAlerts: true });
    await req("POST", "/api/push/subscribe", { subscription: sub(21), tournamentId: TID, players: [], events: ["e"], signupAlerts: true });
    await req("POST", "/api/push/subscribe", { subscription: sub(22), tournamentId: TID, players: [], events: [followId] });

    const ann = await login("ann-push@example.test", "Ann");
    const ben = await login("ben-push@example.test", "Ben");
    const r = await ann("POST", `${R}/register`, { divisionId: div.json.id, partnerEmail: "ben-push@example.test" });
    expect(r.ok, r.error).toBe(true);
    await new Promise((res) => setTimeout(res, 50)); // alerts go out after the response
    expect(sender.sent.map((s) => [s.target.endpoint.split("/").pop(), s.payload.body])).toEqual([["device-20", "New team in Mixed 4.0: Ann & partner TBD"]]);
    expect(sender.sent[0].payload).toMatchObject({ title: "Push Open", url: `/t/${TID}/register` });

    sender.sent = [];
    expect((await ben("POST", `/api/invites/${(r.inviteUrl as string).split("/").pop()}`, {})).ok).toBe(true);
    await new Promise((res) => setTimeout(res, 50));
    expect(sender.sent.map((s) => [s.target.endpoint.split("/").pop(), s.payload.body])).toEqual([["device-20", "Team complete in Mixed 4.0: Ann & Ben"]]);

    // Failed requests and reads send nothing
    sender.sent = [];
    await ann("POST", `${R}/register`, { divisionId: div.json.id });
    await req("GET", R);
    await new Promise((res) => setTimeout(res, 50));
    expect(sender.sent).toEqual([]);

    // Drawing turns the division into a bracket with the id the device already follows
    const cat = await login("cat-push@example.test", "Cat");
    const dan = await login("dan-push@example.test", "Dan");
    const r2 = await cat("POST", `${R}/register`, { divisionId: div.json.id, partnerEmail: "dan-push@example.test" });
    await dan("POST", `/api/invites/${(r2.inviteUrl as string).split("/").pop()}`, {});
    const drawn = await req("POST", `${R}/divisions/${div.json.id}/draw`, {}, true);
    expect(drawn.json.ok, drawn.json.error).toBe(true);
    expect((await req("GET", R)).json.divisions.find((d: { id: string }) => d.id === div.json.id).eventId).toBe(followId);
  });
});
