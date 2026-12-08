import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addEvent, addPlayers, emptyTournament } from "../src/engine/tournament";
import { createApp } from "./app";
import { createUser, markEmailVerified } from "./auth";
import { openDb, type DB } from "./db";
import type { Email, Mailer } from "./mail";
import { addDirector, createTournament, linkPlayer, loadTournament } from "./tournaments";

// Check-in over HTTP: who can check players in, the dispatcher holding matches,
// the desk's no-show list, and the reminders players get.

const TID = "t-checkin";
const PW = "test-password-1";
const T0 = Date.now(); // the desk API reads the real clock

class RecordingMailer implements Mailer {
  name = "outbox" as const;
  sent: Email[] = [];
  async send(m: Email) {
    this.sent.push(m);
  }
}

let db: DB;
let server: Server;
let base: string;
let runTick: (now?: number) => Promise<void>;
const mail = new RecordingMailer();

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
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  }
  static async as(email: string) {
    const c = new Client();
    await c.req("POST", "/api/auth/login", { email, password: PW });
    return c;
  }
  act(action: unknown) {
    return this.req("POST", `/api/tournaments/${TID}/actions`, action);
  }
}

let td: Client, alice: Client;
const state = () => loadTournament(db, TID)!.state;

beforeAll(async () => {
  db = openDb(":memory:");
  let s = emptyTournament({ id: TID, name: "Check-in Open", venue: "", dates: "", courts: 2 });
  s = addPlayers(s, [1, 2, 3, 4].map((i) => ({ id: `p${i}`, name: `Player ${i}` })));
  s = addEvent(s, { id: "e", name: "Doubles", startsAt: "", format: "se", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 } }, [
    ["p1", "p2"],
    ["p3", "p4"],
  ]);
  createTournament(db, s);
  const director = await createUser(db, "td@example.test", "Director", PW);
  const a = await createUser(db, "alice@example.test", "Alice", PW);
  addDirector(db, TID, director.id);
  linkPlayer(db, TID, "p1", a.id);
  markEmailVerified(db, a.id);
  db.prepare("UPDATE users SET notify_email = 1 WHERE id = ?").run(a.id);
  const made = createApp(db, { requireAccount: false, mail });
  runTick = made.runTick;
  server = createServer(made.app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  [td, alice] = await Promise.all([Client.as("td@example.test"), Client.as("alice@example.test")]);
});

afterAll(() => server?.close());

describe("check-in", () => {
  it("lets staff, not players, check in and change the settings", async () => {
    expect((await alice.act({ type: "checkIn", playerIds: ["p1"], checkedIn: true })).status).toBe(403);
    expect((await alice.req("GET", `/api/tournaments/${TID}/checkin`)).status).toBe(403);
    expect((await td.act({ type: "updateSettings", settings: { noShowMinutes: 0 } })).json.error).toMatch(/No-show time/);
    expect((await td.act({ type: "checkIn", playerIds: ["ghost"], checkedIn: true })).status).toBe(404);
    const r = await td.act({ type: "updateSettings", settings: { requireCheckIn: true, noShowMinutes: 5 } });
    expect(r.json.ok, r.json.error).toBe(true);
    // Nobody is in, so the match isn't called.
    expect(state().assignments).toEqual({});
  });

  it("reminds a player whose match is waiting on them, then gives a last call", async () => {
    await runTick(T0);
    const waits = (await td.req("GET", `/api/tournaments/${TID}/checkin`)).json.waits;
    expect(waits.map((w: { playerId: string }) => w.playerId).sort()).toEqual(["p1", "p2", "p3", "p4"]);
    expect(waits.every((w: { noShow: boolean }) => !w.noShow)).toBe(true);
    expect(mail.sent.map((m) => m.subject)).toEqual(["Check in at the desk: your match is ready"]); // only Alice has an account
    expect(mail.sent[0].text).toMatch(/Doubles #1 vs Player 3 \/ Player 4 is waiting for you/);

    await runTick(T0 + 60_000); // no repeat
    expect(mail.sent).toHaveLength(1);
    await runTick(T0 + 5 * 60_000);
    expect(mail.sent.map((m) => m.subject)).toEqual(["Check in at the desk: your match is ready", "Last call: check in now"]);
  });

  it("calls the match as soon as the last player checks in, and clears the waits", async () => {
    const r = await td.act({ type: "checkIn", playerIds: ["p1", "p2", "p3"], checkedIn: true });
    expect(r.json.message).toBe("Player 1 & Player 2 & Player 3 checked in");
    expect(state().assignments).toEqual({});
    await td.act({ type: "checkIn", playerIds: ["p4"], checkedIn: true });
    expect(Object.keys(state().assignments)).toEqual(["e-m1"]);
    await runTick(T0 + 6 * 60_000);
    expect((await td.req("GET", `/api/tournaments/${TID}/checkin`)).json.waits).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM checkin_waits").get()).toEqual({ n: 0 });
  });

  it("clears every check-in for the next day", async () => {
    await td.act({ type: "resetCheckIns" });
    expect(Object.values(state().players).some((p) => p.checkedInAt)).toBe(false);
  });
});
