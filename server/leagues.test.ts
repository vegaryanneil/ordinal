import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LeagueDetail } from "../src/shared/league";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";

// Weekly league nights over HTTP: an organizer creates a season, players join,
// the organizer checks people in, and players enter their own scores.

const PW = "test-password-1";
let server: Server;
let base: string;
let db: DB;

class Client {
  cookie = "";
  async req(method: string, path: string, body: unknown = method === "GET" ? undefined : {}) {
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
    expect((await c.req("POST", "/api/auth/login", { email, password: PW })).status).toBe(200);
    return c;
  }
}

const names = ["org", "ann", "ben", "cat", "dan", "eve", "fay", "gus", "hal"];
const ids: Record<string, string> = {};
const c: Record<string, Client> = {};

beforeAll(async () => {
  db = openDb(":memory:");
  for (const n of names) ids[n] = (await createUser(db, `${n}@example.test`, n[0].toUpperCase() + n.slice(1), PW)).id;
  db.prepare("UPDATE users SET site_role = 'director' WHERE email = 'org@example.test'").run();
  const { app } = createApp(db, { mail: new OutboxMailer(db) });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  for (const n of names) c[n] = await Client.as(`${n}@example.test`);
});
afterAll(() => server.close());

const input = { name: "Tuesday Night Mixer", venue: "Rec Center", city: "Austin", state: "TX", schedule: "Tuesdays 6:30 PM", startsOn: "2099-01-06", weeks: 4, courts: 2, roundsPerNight: 3, gamesTo: 11, maxPlayers: 8 };
let LID = "";
let CODE = "";
const get = async (who = "org"): Promise<LeagueDetail> => (await c[who].req("GET", `/api/leagues/${LID}`)).json.league;

describe("leagues", () => {
  it("only organizers can create one, with a night for every week", async () => {
    expect((await c.ann.req("POST", "/api/leagues", input)).json.error).toMatch(/Start a club first/);
    expect((await c.org.req("POST", "/api/leagues", { ...input, weeks: 0 })).json.error).toBe("Weeks must be 1–26.");
    const r = await c.org.req("POST", "/api/leagues", input);
    expect(r.json.ok, r.json.error).toBe(true);
    LID = r.json.id;
    const l = await get();
    expect(l.canManage).toBe(true);
    expect(l.nights.map((n) => n.date)).toEqual(["2099-01-06", "2099-01-13", "2099-01-20", "2099-01-27"]);
    expect(l.nextNight).toBe("2099-01-06");
    expect(l.inviteCode).toMatch(/^[\w-]{16}$/);
    CODE = l.inviteCode!;
  });

  it("is private: only the invite link lets someone see or join it", async () => {
    // Not in it: the league can't be opened, and isn't listed for joining.
    expect((await c.ann.req("GET", `/api/leagues/${LID}`)).status).toBe(404);
    const list = (await c.ann.req("GET", "/api/leagues")).json;
    expect(list.open).toBeUndefined();
    expect(list.mine).toEqual([]);
    expect((await c.ann.req("POST", `/api/leagues/${LID}/join`)).status).toBe(404);
    // The invite link shows the basics, never the roster.
    const inv = (await c.ann.req("GET", `/api/leagues/invite/${CODE}`)).json.invite;
    expect(inv).toMatchObject({ id: LID, name: "Tuesday Night Mixer", players: 0, joined: false, canManage: false });
    expect(inv.roster).toBeUndefined();
    expect((await c.ann.req("GET", "/api/leagues/invite/not-a-real-code")).status).toBe(404);
  });

  it("lets players join until it's full, and organizers add people by email", async () => {
    for (const n of ["ann", "ben", "cat", "dan", "eve", "fay", "gus"]) {
      const j = await c[n].req("POST", `/api/leagues/invite/${CODE}/join`);
      expect(j.json?.ok, `${j.status} ${JSON.stringify(j.json)}`).toBe(true);
      expect(j.json.id).toBe(LID);
    }
    expect((await c.ann.req("POST", `/api/leagues/invite/${CODE}/join`)).json.error).toBe("Already in this league.");
    expect((await c.ann.req("GET", `/api/leagues/invite/${CODE}`)).json.invite.joined).toBe(true);
    // Members see the league, but not the invite code: that's the organizers' to share.
    expect((await get("ann")).inviteCode).toBeNull();
    expect((await c.ann.req("POST", `/api/leagues/${LID}/players`, { email: "hal@example.test" })).status).toBe(403);
    expect((await c.org.req("POST", `/api/leagues/${LID}/players`, { email: "nobody@example.test" })).json.error).toMatch(/No Ordinal account/);
    expect((await c.org.req("POST", `/api/leagues/${LID}/players`, { email: "HAL@example.test" })).json).toMatchObject({ ok: true, name: "Hal" });
    expect((await c.org.req("POST", `/api/leagues/invite/${CODE}/join`)).json.error).toMatch(/full \(8 players\)/);
    expect((await get("ann")).joined).toBe(true);
    expect((await c.ann.req("GET", "/api/leagues")).json.mine.map((x: { id: string }) => x.id)).toEqual([LID]);
  });

  it("builds rotating-partner rounds from who checked in", async () => {
    const eight = ["ann", "ben", "cat", "dan", "eve", "fay", "gus", "hal"].map((n) => ids[n]);
    expect((await c.ann.req("POST", `/api/leagues/${LID}/nights/1/start`, { present: eight })).status).toBe(403);
    expect((await c.org.req("POST", `/api/leagues/${LID}/nights/1/start`, { present: [ids.org] })).json.error).toMatch(/roster/);
    expect((await c.org.req("POST", `/api/leagues/${LID}/nights/1/start`, { present: eight.slice(0, 3) })).json.error).toMatch(/at least 4 players/);
    const r = await c.org.req("POST", `/api/leagues/${LID}/nights/1/start`, { present: eight });
    expect(r.json.ok, r.json.error).toBe(true);
    const n = (await get()).nights[0];
    expect(n.status).toBe("live");
    expect(n.rounds).toHaveLength(3);
    expect(n.rounds.every((round) => round.games.length === 2 && round.byes.length === 0)).toBe(true);
  });

  it("lets players score their own games and adds them to the standings", async () => {
    const n = (await get()).nights[0];
    const g = n.rounds[0].games[0];
    const playerIn = names.find((x) => ids[x] === g.a[0])!;
    const notIn = names.find((x) => x !== "org" && ![...g.a, ...g.b].includes(ids[x]))!;
    const path = `/api/leagues/${LID}/nights/1/rounds/0/games/0`;
    expect((await c[notIn].req("PUT", path, { score: [11, 4] })).status).toBe(403);
    expect((await c[playerIn].req("PUT", path, { score: [9, 4] })).json.error).toMatch(/go to 11/);
    expect((await c[playerIn].req("PUT", path, { score: [11, 4] })).json.ok).toBe(true);

    const l = await get();
    const top = l.standings.slice(0, 2).map((r) => r.userId).sort();
    expect(top).toEqual([...g.a].sort());
    expect(l.standings[0]).toMatchObject({ wins: 1, losses: 0, pointsFor: 11, pointsAgainst: 4, nights: 1 });
    // Rounds are locked once a score is in
    expect((await c.org.req("POST", `/api/leagues/${LID}/nights/1/start`, { present: n.present })).json.error).toMatch(/can't be changed/);
  });

  it("finishes a night, after which only organizers fix scores", async () => {
    expect((await c.org.req("PUT", `/api/leagues/${LID}/nights/2/status`, { status: "done" })).json.error).toMatch(/Start the night/);
    expect((await c.org.req("PUT", `/api/leagues/${LID}/nights/1/status`, { status: "done" })).json.ok).toBe(true);
    const g = (await get()).nights[0].rounds[1].games[0];
    const playerIn = names.find((x) => ids[x] === g.b[0])!;
    const path = `/api/leagues/${LID}/nights/1/rounds/1/games/0`;
    expect((await c[playerIn].req("PUT", path, { score: [5, 11] })).json.error).toMatch(/finished/);
    expect((await c.org.req("PUT", path, { score: [5, 11] })).json.ok).toBe(true);
    expect((await get()).nextNight).toBe("2099-01-13");
  });

  it("lets organizers edit everything, keeping nights already played", async () => {
    expect((await c.ann.req("PATCH", `/api/leagues/${LID}`, { name: "Hijacked" })).status).toBe(403);
    // Week 1 was played on Jan 6: moving the start moves only the nights still to come.
    const r = await c.org.req("PATCH", `/api/leagues/${LID}`, {
      name: "Tuesday Night Mixer II",
      venue: "Eastside Courts",
      city: "Round Rock",
      state: "TX",
      schedule: "Tuesdays 7:00 PM",
      startsOn: "2099-02-03",
      weeks: 5,
      courts: 3,
    });
    expect(r.json.ok, r.json.error).toBe(true);
    const l = await get();
    expect(l).toMatchObject({ name: "Tuesday Night Mixer II", venue: "Eastside Courts", city: "Round Rock", schedule: "Tuesdays 7:00 PM", weeks: 5, courts: 3 });
    expect(l.nights.map((n) => n.date)).toEqual(["2099-01-06", "2099-02-10", "2099-02-17", "2099-02-24", "2099-03-03"]);
    // Guard rails: the season can't drop a played week; limits can't go under the roster; game length is fixed once scored.
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { weeks: 0 })).json.error).toBe("Weeks must be 1–26.");
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { maxPlayers: 4 })).json.error).toMatch(/can't be lower than 8/);
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { gamesTo: 15 })).json.error).toMatch(/Scores are already in/);
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { name: "" })).json.error).toBe("League name is required.");
    // Shorter season drops only the unplayed weeks at the end.
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { weeks: 2 })).json.ok).toBe(true);
    expect((await get()).nights.map((n) => n.week)).toEqual([1, 2]);
  });

  it("moves a single night, but not one already played", async () => {
    expect((await c.org.req("PUT", `/api/leagues/${LID}/nights/2/date`, { date: "2099-02-12" })).json.ok).toBe(true);
    expect((await get()).nights[1].date).toBe("2099-02-12");
    expect((await c.org.req("PUT", `/api/leagues/${LID}/nights/1/date`, { date: "2099-01-07" })).json.error).toMatch(/already started/);
    expect((await c.ann.req("PUT", `/api/leagues/${LID}/nights/2/date`, { date: "2099-02-13" })).status).toBe(403);
  });

  it("replaces the invite link, and the old one stops working", async () => {
    const r = await c.org.req("POST", `/api/leagues/${LID}/invite/reset`);
    expect(r.json.inviteCode).not.toBe(CODE);
    expect((await c.hal.req("GET", `/api/leagues/invite/${CODE}`)).status).toBe(404);
    CODE = r.json.inviteCode;
    expect((await c.hal.req("GET", `/api/leagues/invite/${CODE}`)).json.invite.joined).toBe(true);
  });

  it("lists leagues in season for everyone, without who's in them", async () => {
    // A league that started last week, run by org; ann isn't in it.
    const today = new Date().toISOString().slice(0, 10);
    const lastWeek = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
    const r = await c.org.req("POST", "/api/leagues", { ...input, name: "Season Now", startsOn: lastWeek, weeks: 6 });
    const code = (await c.org.req("GET", `/api/leagues/${r.json.id}`)).json.league.inviteCode;
    await c.ben.req("POST", `/api/leagues/invite/${code}/join`);
    const asAnn = (await c.ann.req("GET", "/api/leagues")).json.active as { id: string | null; name: string; week: number; players: number }[];
    const row = asAnn.find((a) => a.name === "Season Now")!;
    expect(row).toMatchObject({ id: null, week: 2, players: 1 });
    expect(JSON.stringify(asAnn)).not.toMatch(/Ben|ben@/);
    expect(asAnn.some((a) => a.name.startsWith("Tuesday Night Mixer"))).toBe(false); // hasn't started yet (2099)
    // Its own players get a link to it.
    expect(((await c.ben.req("GET", "/api/leagues")).json.active as { id: string; name: string }[]).find((a) => a.name === "Season Now")!.id).toBe(r.json.id);
    expect(today >= lastWeek).toBe(true);
  });

  it("emails players when they join or are added", async () => {
    const mail = db.prepare("SELECT to_email AS t, subject FROM email_outbox WHERE subject LIKE 'You''re in:%'").all() as { t: string; subject: string }[];
    expect(mail.map((m) => m.t)).toEqual(expect.arrayContaining(["ann@example.test", "hal@example.test"]));
  });

  it("is read-only for guests and gone once deleted", async () => {
    const guest = new Client();
    await guest.req("POST", "/api/auth/guest");
    expect((await guest.req("GET", `/api/leagues/${LID}`)).status).toBe(404);
    expect((await guest.req("POST", `/api/leagues/invite/${CODE}/join`)).status).toBe(401);
    expect((await c.ann.req("DELETE", `/api/leagues/${LID}`)).status).toBe(403);
    expect((await c.org.req("DELETE", `/api/leagues/${LID}`)).json.ok).toBe(true);
    expect((await c.org.req("GET", `/api/leagues/${LID}`)).status).toBe(404);
  });
});
