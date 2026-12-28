import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LeagueDetail } from "../src/shared/league";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";
import { recomputeRatings } from "./ratings";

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

const input = { name: "Tuesday Night Mixer", venue: "Rec Center", city: "Austin", state: "TX", days: [2], time: "6:30", period: "PM", startsOn: "2099-01-06", weeks: 4, courts: 2, roundsPerNight: 3, gamesTo: 11, maxPlayers: 8 };
let LID = "";
let CODE = "";
const get = async (who = "org"): Promise<LeagueDetail> => (await c[who].req("GET", `/api/leagues/${LID}`)).json.league;

describe("leagues", () => {
  it("only organizers can create one, with a night for every week", async () => {
    expect((await c.ann.req("POST", "/api/leagues", input)).json.error).toMatch(/Apply to be a Tournament Director/);
    expect((await c.org.req("POST", "/api/leagues", { ...input, weeks: 0 })).json.error).toBe("Weeks must be 1–26.");
    // Day and time are picked, not typed: at least one day, HH:MM, and AM or PM.
    // A new league needs its venue, city and state too.
    for (const [gap, error] of [
      [{ venue: " " }, "Add the venue."],
      [{ city: "" }, "Add the city."],
      [{ state: undefined }, "Choose the state."],
    ] as const)
      expect((await c.org.req("POST", "/api/leagues", { ...input, ...gap })).json.error).toBe(error);
    expect((await c.org.req("POST", "/api/leagues", { ...input, days: [] })).json.error).toMatch(/at least one day/);
    for (const time of ["6:30pm", "13:00", "0:30", "6", "06:3"]) expect((await c.org.req("POST", "/api/leagues", { ...input, time })).json.error).toMatch(/HH:MM/);
    expect((await c.org.req("POST", "/api/leagues", { ...input, period: undefined })).json.error).toMatch(/AM or PM/);
    expect((await c.org.req("POST", "/api/leagues", { ...input, days: [4] })).json.error).toMatch(/first session is a Tuesday.*Thursday/);
    const r = await c.org.req("POST", "/api/leagues", input);
    expect(r.json.ok, r.json.error).toBe(true);
    LID = r.json.id;
    const l = await get();
    expect(l.canManage).toBe(true);
    expect(l.nights.map((n) => n.date)).toEqual(["2099-01-06", "2099-01-13", "2099-01-20", "2099-01-27"]);
    expect(l.nextNight).toBe("2099-01-06");
    expect(l).toMatchObject({ days: [2], time: "06:30", period: "PM", schedule: "Tuesdays · 06:30 PM" });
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

  it("lets checked-in players enter scores, which count once someone else confirms", async () => {
    const n = (await get()).nights[0];
    const g = n.rounds[0].games[0];
    const playerIn = names.find((x) => ids[x] === g.a[0])!;
    const notIn = names.find((x) => x !== "org" && ![...g.a, ...g.b].includes(ids[x]))!;
    const path = `/api/leagues/${LID}/nights/1/rounds/0/games/0`;
    const partner = names.find((x) => ids[x] === g.a[1])!;
    const rival = names.find((x) => ids[x] === g.b[0])!;
    const yes = (who: string, score: number[]) => c[who].req("POST", `${path}/confirm`, { score });
    const now = async () => (await get()).nights[0].rounds[0].games[0];
    expect((await c[playerIn].req("PUT", path, { score: [9, 4] })).json.error).toMatch(/go to 11/);
    expect((await yes(rival, [11, 4])).json.error).toMatch(/no score to confirm/);

    // Someone checked in but not in the match can enter it. They can't confirm it, and it doesn't count yet.
    expect((await c[notIn].req("PUT", path, { score: [11, 4] })).json).toMatchObject({ ok: true, confirmed: false });
    expect(await now()).toMatchObject({ score: null, pending: { score: [11, 4], by: ids[notIn] } });
    expect((await get()).standings).toEqual([]);
    expect((await yes(notIn, [11, 4])).status).toBe(403);
    const bystander = names.find((x) => x !== "org" && x !== notIn && ![...g.a, ...g.b].includes(ids[x]))!;
    expect((await yes(bystander, [11, 4])).status).toBe(403);
    expect((await c[bystander].req("PUT", path, { score: [4, 11] })).json.error).toMatch(/already waiting/);
    expect((await c[bystander].req("PUT", path, { score: null })).status).toBe(403);
    // Waiting scores lock the rounds too.
    expect((await c.org.req("POST", `/api/leagues/${LID}/nights/1/start`, { present: n.present })).json.error).toMatch(/can't be changed/);

    // A player in the match can put in a different score; then it's theirs, and someone else confirms.
    expect((await c[playerIn].req("PUT", path, { score: [11, 6] })).json.confirmed).toBe(false);
    expect((await yes(playerIn, [11, 6])).json.error).toMatch(/someone else/);
    expect((await yes(rival, [11, 4])).json.error).toMatch(/just changed/);
    // A page showing an old match-up can't score or confirm the new one.
    expect((await c[rival].req("POST", `${path}/confirm`, { score: [11, 6], players: [ids.ann] })).status).toBe(409);
    expect((await yes(rival, [11, 6])).json.ok).toBe(true);
    expect((await now()).pending).toBeUndefined();
    expect((await c[partner].req("PUT", path, { score: [11, 9] })).json.error).toMatch(/confirmed. Ask an organizer/);

    // The organizer can clear it, and two people typing the same score settles it.
    expect((await c.org.req("PUT", path, { score: null })).json.ok).toBe(true);
    expect((await c[playerIn].req("PUT", path, { score: [11, 4] })).json.confirmed).toBe(false);
    expect((await c[partner].req("PUT", path, { score: [11, 4] })).json.confirmed).toBe(true);

    const l = await get();
    const top = l.standings.slice(0, 2).map((r) => r.userId).sort();
    expect(top).toEqual([...g.a].sort());
    expect(l.standings[0]).toMatchObject({ wins: 1, losses: 0, pointsFor: 11, pointsAgainst: 4, nights: 1 });
    // Rounds are locked once a score is in
    expect((await c.org.req("POST", `/api/leagues/${LID}/nights/1/start`, { present: n.present })).json.error).toMatch(/can't be changed/);
  });

  it("finishes a night, after which only organizers fix scores", async () => {
    expect((await c.org.req("PUT", `/api/leagues/${LID}/nights/2/status`, { status: "done" })).json.error).toMatch(/Start the session/);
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
      time: "07:00",
      startsOn: "2099-02-03",
      weeks: 5,
      courts: 3,
    });
    expect(r.json.ok, r.json.error).toBe(true);
    const l = await get();
    expect(l).toMatchObject({ name: "Tuesday Night Mixer II", venue: "Eastside Courts", city: "Round Rock", schedule: "Tuesdays · 07:00 PM", weeks: 5, courts: 3 });
    expect(l.nights.map((n) => n.date)).toEqual(["2099-01-06", "2099-02-10", "2099-02-17", "2099-02-24", "2099-03-03"]);
    // Guard rails: the season can't drop a played week; limits can't go under the roster; game length is fixed once scored.
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { weeks: 0 })).json.error).toBe("Weeks must be 1–26.");
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { time: "7 pm" })).json.error).toMatch(/HH:MM/);
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { period: "pm" })).json.error).toMatch(/AM or PM/);
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { maxPlayers: 4 })).json.error).toMatch(/can't be lower than 8/);
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { gamesTo: 15 })).json.error).toMatch(/Scores are already in/);
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { name: "" })).json.error).toBe("League name is required.");
    // Shorter season drops only the unplayed weeks at the end.
    expect((await c.org.req("PATCH", `/api/leagues/${LID}`, { weeks: 2 })).json.ok).toBe(true);
    expect((await get()).nights.map((n) => n.week)).toEqual([1, 2]);
  });

  it("plays several days a week: a night on each day", async () => {
    // Tue Feb 3 2099 start, Tuesdays and Thursdays, 2 weeks → 4 nights.
    const r = await c.org.req("POST", "/api/leagues", { ...input, name: "Twice a Week", days: [4, 2], time: "09:15", period: "AM", startsOn: "2099-02-03", weeks: 2 });
    expect(r.json.ok, r.json.error).toBe(true);
    let l = (await c.org.req("GET", `/api/leagues/${r.json.id}`)).json.league as LeagueDetail;
    expect(l.days).toEqual([2, 4]);
    expect(l.schedule).toBe("Tuesdays & Thursdays · 09:15 AM");
    expect(l.nights.map((n) => n.date)).toEqual(["2099-02-03", "2099-02-05", "2099-02-10", "2099-02-12"]);
    // Adding Saturday adds nights; the AM/PM and time change on their own.
    expect((await c.org.req("PATCH", `/api/leagues/${r.json.id}`, { days: [2, 4, 6], period: "PM" })).json.ok).toBe(true);
    l = (await c.org.req("GET", `/api/leagues/${r.json.id}`)).json.league;
    expect(l.nights).toHaveLength(6);
    expect(l.schedule).toBe("Tuesdays, Thursdays & Saturdays · 09:15 PM");
    expect((await c.org.req("DELETE", `/api/leagues/${r.json.id}`)).json.ok).toBe(true);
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
    const r = await c.org.req("POST", "/api/leagues", { ...input, name: "Season Now", startsOn: lastWeek, days: [new Date(lastWeek).getUTCDay()], weeks: 6 });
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

describe("league formats", () => {
  const eight = () => ["ann", "ben", "cat", "dan", "eve", "fay", "gus", "hal"];
  /** A league in `format`, with the eight players joined. */
  async function make(format: object, extra: object = {}) {
    const r = await c.org.req("POST", "/api/leagues", { ...input, name: `Fmt ${(format as { kind: string }).kind} ${Math.random().toString(36).slice(2, 6)}`, format, ...extra });
    expect(r.json.ok, r.json.error).toBe(true);
    const code = (await c.org.req("GET", `/api/leagues/${r.json.id}`)).json.league.inviteCode;
    for (const n of eight()) expect((await c[n].req("POST", `/api/leagues/invite/${code}/join`)).json.ok).toBe(true);
    return r.json.id as string;
  }
  const load = async (id: string): Promise<LeagueDetail> => (await c.org.req("GET", `/api/leagues/${id}`)).json.league;
  const winAll = async (id: string, week: number, round: number) => {
    const n = (await load(id)).nights.find((x) => x.week === week)!;
    for (let gi = 0; gi < n.rounds[round].games.length; gi++) {
      const r = await c.org.req("PUT", `/api/leagues/${id}/nights/${week}/rounds/${round}/games/${gi}`, { score: [11, 7] });
      expect(r.json.ok, r.json.error).toBe(true);
    }
  };

  it("counts league games toward ORS unless the organizer turns it off", async () => {
    const id = await make({ kind: "rotating", scoring: "sideout", winBy: 2, rankBy: "wins" });
    expect((await load(id)).countsForOrs).toBe(true); // on by default
    await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: eight().map((n) => ids[n]) });
    await winAll(id, 1, 0);
    const rows = () => (db.prepare("SELECT COUNT(*) AS n FROM ors_history WHERE tournament_id = ?").get(`league:${id}`) as { n: number }).n;
    recomputeRatings(db);
    expect(rows()).toBe(8); // two doubles games, four players each
    const me = (await c.ann.req("GET", "/api/ratings/me/history?kind=doubles")).json;
    expect(me.matches.some((m: { tournament: string }) => m.tournament.startsWith("Fmt rotating"))).toBe(true);
    // Players can't change it; the organizer can, and the games drop out
    expect((await c.ann.req("PATCH", `/api/leagues/${id}`, { countsForOrs: false })).status).toBe(403);
    expect((await c.org.req("PATCH", `/api/leagues/${id}`, { countsForOrs: false })).json.ok).toBe(true);
    expect((await load(id)).countsForOrs).toBe(false);
    recomputeRatings(db);
    expect(rows()).toBe(0);
    // A league made with it off starts off
    const off = await c.org.req("POST", "/api/leagues", { ...input, name: "Social night", countsForOrs: false });
    expect((await load(off.json.id)).countsForOrs).toBe(false);
  });

  it("rejects an unknown format and keeps scoring rules per league", async () => {
    expect((await c.org.req("POST", "/api/leagues", { ...input, format: { kind: "bracket", scoring: "rally", winBy: 2 } })).json.error).toMatch(/format/);
    const id = await make({ kind: "rotating", scoring: "rally", winBy: 1, rankBy: "winPct" }, { gamesTo: 15, maxPlayers: 8 });
    expect((await load(id)).format).toMatchObject({ kind: "rotating", scoring: "rally", winBy: 1, rankBy: "winPct" });
    await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: eight().map((n) => ids[n]) });
    const bad = await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/0`, { score: [17, 15] });
    expect(bad.json.error).toMatch(/end at 15/);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/0`, { score: [15, 14] })).json.ok).toBe(true);
    // Once nights are played, the format is locked; the standings ranking can still change.
    expect((await c.org.req("PATCH", `/api/leagues/${id}`, { format: { kind: "ladder", scoring: "rally", winBy: 1 } })).json.error).toMatch(/can't change/);
    expect((await c.org.req("PATCH", `/api/leagues/${id}`, { format: { kind: "rotating", scoring: "sideout", winBy: 1 } })).json.error).toMatch(/scoring rules/);
    expect((await c.org.req("PATCH", `/api/leagues/${id}`, { format: { kind: "rotating", scoring: "rally", winBy: 1, rankBy: "wins" } })).json.ok).toBe(true);
  });

  it("fixed partners: the organizer pairs teams and teams play teams", async () => {
    const id = await make({ kind: "fixed", scoring: "sideout", winBy: 2 });
    const teams = [["ann", "ben"], ["cat", "dan"], ["eve", "fay"], ["gus", "hal"]].map((t) => t.map((n) => ids[n]));
    expect((await c.ann.req("PUT", `/api/leagues/${id}/teams`, { teams })).status).toBe(403);
    expect((await c.org.req("PUT", `/api/leagues/${id}/teams`, { teams: [[ids.ann, ids.ben], [ids.ben, ids.cat]] })).json.error).toMatch(/one team/);
    expect((await c.org.req("PUT", `/api/leagues/${id}/teams`, { teams })).json.ok).toBe(true);
    // Someone checked in without their partner can't play.
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: [ids.ann, ids.cat, ids.dan, ids.eve, ids.fay] })).json.error).toMatch(/Ann isn't checked in with a partner/);
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: teams.flat() })).json.ok).toBe(true);
    const l = await load(id);
    for (const g of l.nights[0].rounds.flatMap((r) => r.games)) {
      expect(teams).toContainEqual(g.a);
      expect(teams).toContainEqual(g.b);
    }
    await winAll(id, 1, 0);
    const st = (await load(id)).standings;
    expect(st).toHaveLength(4);
    expect(st[0].name).toMatch(/ & /);
    // Leaving breaks up the team.
    await c.hal.req("POST", `/api/leagues/${id}/leave`);
    expect((await load(id)).teams).toHaveLength(3);
  });

  it("singles: one player a side", async () => {
    const id = await make({ kind: "singles", scoring: "sideout", winBy: 2 });
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: eight().map((n) => ids[n]) })).json.ok).toBe(true);
    const r0 = (await load(id)).nights[0].rounds[0];
    expect(r0.games).toHaveLength(2); // 2 courts
    expect(r0.games.every((g) => g.a.length === 1 && g.b.length === 1)).toBe(true);
    expect(r0.byes).toHaveLength(4);
  });

  it("up and down the river: the next round appears when the last score is in", async () => {
    const id = await make({ kind: "river", scoring: "sideout", winBy: 2 });
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: eight().map((n) => ids[n]) })).json.ok).toBe(true);
    let n = (await load(id)).nights[0];
    expect(n.rounds).toHaveLength(1);
    const r1 = n.rounds[0];
    await winAll(id, 1, 0);
    n = (await load(id)).nights[0];
    expect(n.rounds).toHaveLength(2);
    const court1 = n.rounds[1].games.find((g) => g.court === 1)!;
    const winners1 = r1.games.find((g) => g.court === 1)!.a;
    const winners2 = r1.games.find((g) => g.court === 2)!.a;
    expect([...court1.a, ...court1.b].sort()).toEqual([...winners1, ...winners2].sort());
    // Fixing round 1 before round 2 has scores rebuilds round 2; once round 2 has scores, players can't.
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/0`, { score: [7, 11] })).json.ok).toBe(true);
    await winAll(id, 1, 1);
    const player = names.find((x) => [...r1.games[1].a, ...r1.games[1].b].includes(ids[x]))!;
    expect((await c[player].req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/1`, { score: [7, 11] })).json.error).toMatch(/confirmed. Ask an organizer/);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/1`, { score: [7, 11] })).json.error).toMatch(/Later rounds/);
    // Same winner, so nobody moves: a typo can still be fixed, and the later rounds stand.
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/1`, { score: [11, 9] })).json.ok).toBe(true);
    expect((await load(id)).nights[0].rounds[1].games.every((g) => g.score)).toBe(true);
    await winAll(id, 1, 2);
    expect((await load(id)).nights[0].rounds).toHaveLength(3); // rounds per night is 3: no fourth
  });

  it("winners stay, losers split: winning pairs move up together", async () => {
    const id = await make({ kind: "split", scoring: "rally", winBy: 2 });
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: eight().map((n) => ids[n]) })).json.ok).toBe(true);
    const r1 = (await load(id)).nights[0].rounds[0];
    await winAll(id, 1, 0);
    const r2 = (await load(id)).nights[0].rounds[1];
    const top = r2.games.find((g) => g.court === 1)!;
    expect([top.a, top.b]).toEqual([r1.games.find((g) => g.court === 1)!.a, r1.games.find((g) => g.court === 2)!.a]);
    expect((await load(id)).format.kind).toBe("split");
  });

  it("team league: named teams play matches, lineups can change, ties go to a DreamBreaker", async () => {
    const id = await make({ kind: "team", scoring: "rally", winBy: 2, match: { slots: ["open", "open"], dreambreaker: true } }, { gamesTo: 15 });
    const P = (xs: string[]) => xs.map((n) => ids[n]);
    expect((await c.ann.req("PUT", `/api/leagues/${id}/squads`, { squads: [] })).status).toBe(403);
    expect((await c.org.req("PUT", `/api/leagues/${id}/squads`, { squads: [{ name: "A", players: P(["ann"]) }, { name: "B", players: P(["ann"]) }] })).json.error).toMatch(/on two teams/);
    expect((await c.org.req("PUT", `/api/leagues/${id}/squads`, { squads: [{ name: "Hawks", players: [] }, { name: "hawks", players: [] }] })).json.error).toMatch(/own name/);
    const r = await c.org.req("PUT", `/api/leagues/${id}/squads`, {
      squads: [
        { name: "Hawks", players: P(["ann", "ben", "cat", "dan"]) },
        { name: "Owls", players: P(["eve", "fay", "gus", "hal"]) },
      ],
    });
    expect(r.json.ok, r.json.error).toBe(true);
    let l = await load(id);
    const [hawks, owls] = l.squads;
    expect(hawks.id).toMatch(/^t-/);
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: P(eight()) })).json.ok).toBe(true);
    l = await load(id);
    let n = l.nights[0];
    expect(n.rounds).toHaveLength(2);
    expect(n.rounds[0].games[0].match).toMatchObject({ slot: "open" });
    // Organizers change who plays before it's scored; players from the other team are refused.
    const g0 = n.rounds[0].games[0];
    const homeIsHawks = g0.match!.a === hawks.id;
    const home = homeIsHawks ? P(["cat", "dan"]) : P(["gus", "hal"]);
    const away = homeIsHawks ? P(["eve", "fay"]) : P(["ann", "ben"]);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/0/lineup`, { a: away, b: away })).json.error).toMatch(/Pick players from/);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/0/lineup`, { a: home, b: away })).json.ok).toBe(true);
    expect((await c.ann.req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/0/lineup`, { a: home, b: away })).status).toBe(403);
    // One game each: tied, so a DreamBreaker (rally to 21) appears.
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/0`, { score: [15, 9] })).json.ok).toBe(true);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/1/games/0`, { score: [9, 15] })).json.ok).toBe(true);
    n = (await load(id)).nights[0];
    expect(n.rounds).toHaveLength(3);
    expect(n.rounds[2].games[0].match!.slot).toBe("dreambreaker");
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/2/games/0`, { score: [15, 9] })).json.error).toMatch(/go to 21/);
    // Fixing a score so the match isn't tied takes the unplayed DreamBreaker away again.
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/1/games/0`, { score: [15, 9] })).json.ok).toBe(true);
    expect((await load(id)).nights[0].rounds).toHaveLength(2);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/1/games/0`, { score: [9, 15] })).json.ok).toBe(true);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/2/games/0`, { score: [21, 18] })).json.ok).toBe(true);
    l = await load(id);
    expect(l.standings[0]).toMatchObject({ userId: l.nights[0].rounds[0].games[0].match!.a, wins: 1, losses: 0, gamesWon: 2, gamesLost: 1 });
    expect(l.standings.map((x) => x.name).sort()).toEqual(["Hawks", "Owls"]);
    // Leaving takes you off your team.
    await c.hal.req("POST", `/api/leagues/${id}/leave`);
    expect((await load(id)).squads.find((s) => s.id === owls.id)!.players).not.toContain(ids.hal);
  });

  it("river: a waiting score doesn't start the next round until it's confirmed", async () => {
    const id = await make({ kind: "river", scoring: "sideout", winBy: 2 });
    await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: eight().map((n) => ids[n]) });
    const games = (await load(id)).nights[0].rounds[0].games;
    for (const [gi, g] of games.entries()) {
      const who = names.find((x) => ids[x] === g.a[0])!;
      expect((await c[who].req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/${gi}`, { score: [11, 2] })).json.ok).toBe(true);
    }
    expect((await load(id)).nights[0].rounds).toHaveLength(1);
    expect((await c.ann.req("POST", `/api/leagues/${id}/nights/1/confirm-all`)).status).toBe(403);
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/confirm-all`)).json.count).toBe(2);
    expect((await load(id)).nights[0].rounds).toHaveLength(2);
    // Only the latest round can be changed by hand.
    const rounds = (await load(id)).nights[0].rounds;
    const as = (g: { court: number; a: string[]; b: string[] }, from: number) => ({ from, court: g.court, a: g.a, b: g.b });
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0`, { games: rounds[0].games.map(as) })).json.error).toMatch(/latest round/);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/2`, { games: rounds[1].games.map(as) })).json.error).toMatch(/latest round/);
    // Score one game, drop the other: the round is over, so the next one appears.
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/1/games/0`, { score: [11, 3] })).json.ok).toBe(true);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/1`, { games: [as(rounds[1].games[0], 0)] })).json.ok).toBe(true);
    const n = (await load(id)).nights[0];
    expect(n.rounds).toHaveLength(3);
    expect([...n.rounds[2].games.flatMap((g) => [...g.a, ...g.b]), ...n.rounds[2].byes].sort()).toEqual(eight().map((x) => ids[x]).sort());
  });

  it("organizers change match-ups by hand", async () => {
    const id = await make({ kind: "rotating", scoring: "sideout", winBy: 2 });
    const at = `/api/leagues/${id}/nights/1`;
    const six = ["ann", "ben", "cat", "dan", "eve", "fay"].map((n) => ids[n]);
    const [ann, ben, cat, dan, eve, fay] = six;
    const put = (round: number, games: object[], who = "org") => c[who].req("PUT", `${at}/rounds/${round}`, { games });
    const g1 = { from: 0, court: 1, a: [ann, ben], b: [cat, dan] };
    expect((await put(0, [g1])).json.error).toMatch(/Start the session first/);
    expect((await c.org.req("POST", `${at}/start`, { present: six })).json.ok).toBe(true);

    expect((await put(0, [g1], "ann")).status).toBe(403);
    expect((await put(0, [g1])).json.ok).toBe(true);
    let n = (await load(id)).nights[0];
    expect(n.rounds[0]).toMatchObject({ games: [{ court: 1, a: [ann, ben], b: [cat, dan], score: null }], byes: [eve, fay] });

    // Nonsense is refused, and nothing changes.
    for (const [games, error] of [
      [[], /at least one game/],
      [[{ ...g1, b: [cat, ann] }], /Ann is in this round twice/],
      [[{ ...g1, b: [cat] }], /two players/],
      [[{ ...g1, b: [cat, ids.org] }], /two players/],
      [[{ ...g1, court: 3 }], /court from 1 to 2/],
      [[g1, { from: null, court: 1, a: [eve, fay], b: [ids.gus, ids.hal] }], /Two games are on Court 1/],
      [[g1, g1, g1], /up to 2 games/],
    ] as [object[], RegExp][])
      expect((await put(0, games)).json.error).toMatch(error);
    expect((await put(9, [g1])).status).toBe(404);
    expect((await load(id)).nights[0].rounds[0]).toEqual(n.rounds[0]);

    // Gus and Hal turn up late: giving them a game checks them in, and they sit out where they aren't playing.
    expect((await put(0, [g1, { from: null, court: 2, a: [eve, ids.gus], b: [fay, ids.hal] }])).json.ok).toBe(true);
    n = (await load(id)).nights[0];
    expect(n.present).toHaveLength(8);
    expect(n.rounds[0].byes).toEqual([]);
    expect(n.rounds[1].byes).toEqual(expect.arrayContaining([ids.gus, ids.hal]));

    // A scored game keeps its players and its score, but can move court.
    expect((await c.gus.req("PUT", `${at}/rounds/0/games/0`, { score: [11, 5] })).json.confirmed).toBe(false);
    const g2 = { from: 1, court: 1, a: [eve, fay], b: [ids.gus, ids.hal] };
    expect((await put(0, [{ ...g1, a: [ann, cat], b: [ben, dan] }, { ...g2, court: 2 }])).json.error).toMatch(/has a score now/);
    expect((await put(0, [g2])).json.error).toMatch(/Clear it before removing/);
    expect((await put(0, [{ ...g1, court: 2 }, g2])).json.ok).toBe(true);
    n = (await load(id)).nights[0];
    expect(n.rounds[0].games.map((g) => [g.court, g.a, g.pending?.score])).toEqual([[1, [eve, fay], undefined], [2, [ann, ben], [11, 5]]]);

    // Rounds can be added, and removed while they have no scores.
    expect((await put(3, [{ ...g1, from: null }])).json.ok).toBe(true);
    expect((await load(id)).nights[0].rounds).toHaveLength(4);
    expect((await c.org.req("DELETE", `${at}/rounds/0`)).json.error).toMatch(/has scores/);
    expect((await c.ann.req("DELETE", `${at}/rounds/3`)).status).toBe(403);
    expect((await c.org.req("DELETE", `${at}/rounds/3`)).json.ok).toBe(true);
    expect((await load(id)).nights[0].rounds).toHaveLength(3);

    // Finished nights are left alone, but a waiting score can still be confirmed.
    expect((await c.org.req("PUT", `${at}/status`, { status: "done" })).json.ok).toBe(true);
    expect((await put(1, [{ ...g1, from: null }])).json.error).toMatch(/Reopen it/);
    expect((await c.cat.req("POST", `${at}/rounds/0/games/1/confirm`, { score: [11, 5] })).json.ok).toBe(true);
    expect((await load(id)).standings.find((x) => x.userId === ann)).toMatchObject({ wins: 1 });
    // Someone who has left the league can't see or score it.
    await c.dan.req("POST", `/api/leagues/${id}/leave`);
    expect((await c.dan.req("PUT", `${at}/rounds/0/games/0`, { score: [11, 5] })).status).toBe(404);
  });

  it("shows short names in alphabetical order", async () => {
    const id = await make({ kind: "rotating", scoring: "sideout", winBy: 2 });
    const set = (n: string, name: string) => db.prepare("UPDATE users SET name = ? WHERE id = ?").run(name, ids[n]);
    const was = Object.fromEntries(eight().map((n) => [n, (db.prepare("SELECT name FROM users WHERE id = ?").get(ids[n]) as { name: string }).name]));
    set("ann", "Zoe Young");
    set("hal", "Ben Smith");
    set("gus", "Ben Stone");
    const l = await load(id);
    expect(l.roster.map((r) => r.name)).toEqual(["Ben Sm.", "Ben St.", ...["ben", "cat", "dan", "eve", "fay"].map((n) => was[n]), "Zoe Y."].sort((a, b) => a.localeCompare(b)));
    expect(JSON.stringify(l)).not.toMatch(/Young|Smith|Stone/); // full last names stay on the server
    for (const n of eight()) set(n, was[n]);
  });

  it("gives first choice by a draw, then to the likelier winner once round 1 is scored", async () => {
    const id = await make({ kind: "fixed", scoring: "sideout", winBy: 2 }, { courts: 1 });
    const teams = [["ann", "ben"], ["cat", "dan"]].map((t) => t.map((n) => ids[n]));
    await c.org.req("PUT", `/api/leagues/${id}/teams`, { teams });
    await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: teams.flat() });
    const rounds = async () => (await load(id)).nights[0].rounds;
    const before = await rounds();
    expect(["a", "b"]).toContain(before[0].games[0].first);
    expect((await rounds())[0].games[0].first).toBe(before[0].games[0].first); // the draw doesn't change on reload
    expect(before.slice(1).map((r) => r.games[0].first)).toEqual(["wait", "wait"]);
    const winner = before[0].games[0].a.join();
    // A score nobody has confirmed changes nothing.
    const player = names.find((x) => ids[x] === before[0].games[0].a[0])!;
    await c[player].req("PUT", `/api/leagues/${id}/nights/1/rounds/0/games/0`, { score: [11, 4] });
    expect((await rounds())[1].games[0].first).toBe("wait");
    await c.org.req("POST", `/api/leagues/${id}/nights/1/confirm-all`);
    for (const r of (await rounds()).slice(1)) expect(r.games[0][r.games[0].first as "a" | "b"].join()).toBe(winner);
    expect(db.prepare("SELECT rounds_json AS j FROM league_nights WHERE league_id = ? AND week = 1").get(id)).not.toMatchObject({ j: expect.stringContaining("first") });
  });

  it("fixed partners: match-ups are changed a team at a time", async () => {
    const id = await make({ kind: "fixed", scoring: "sideout", winBy: 2 });
    const teams = [["ann", "ben"], ["cat", "dan"], ["eve", "fay"], ["gus", "hal"]].map((t) => t.map((n) => ids[n]));
    await c.org.req("PUT", `/api/leagues/${id}/teams`, { teams });
    await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: teams.slice(0, 3).flat() });
    const put = (a: string[], b: string[]) => c.org.req("PUT", `/api/leagues/${id}/nights/1/rounds/0`, { games: [{ from: 0, court: 1, a, b }] });
    expect((await put([ids.ann, ids.cat], teams[2])).json.error).toMatch(/one of the league's teams/);
    expect((await put(teams[3], teams[0])).json.ok).toBe(true);
    const n = (await load(id)).nights[0];
    expect(n.rounds[0].games[0]).toMatchObject({ a: teams[3], b: teams[0] });
    expect(n.present).toHaveLength(8);
  });

  it("team league: the organizer picks which teams meet", async () => {
    const id = await make({ kind: "team", scoring: "rally", winBy: 2, match: { slots: ["open", "open"], dreambreaker: true } }, { gamesTo: 15 });
    const pairs = [["ann", "ben"], ["cat", "dan"], ["eve", "fay"], ["gus", "hal"]].map((t) => t.map((n) => ids[n]));
    await c.org.req("PUT", `/api/leagues/${id}/squads`, { squads: pairs.map((players, i) => ({ id: `s${i}`, name: `Team ${i}`, players })) });
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: pairs.slice(0, 3).flat() })).json.ok).toBe(true);
    const at = `/api/leagues/${id}/nights/1`;
    const put = (matches: object[], who = "org") => c[who].req("PUT", `${at}/matches`, { matches });
    expect((await put([{ court: 1, a: "s0", b: "s1" }], "ann")).status).toBe(403);
    expect((await put([{ court: 1, a: "s0", b: "s0" }])).json.error).toMatch(/two matches/);
    expect((await put([{ court: 1, a: "s0", b: "nope" }])).json.error).toMatch(/Pick two teams/);
    expect((await put([{ court: 1, a: "s0", b: "s1" }])).json.ok).toBe(true);
    let n = (await load(id)).nights[0];
    expect(n.rounds.map((r) => r.games.map((g) => [g.match!.a, g.match!.b].sort()))).toEqual([[["s0", "s1"]], [["s0", "s1"]]]);
    expect(n.rounds[0].byes.sort()).toEqual([...pairs[2]].sort());

    // Once a match has a score its teams stay; it can move court, and another match (with a late team) can be added.
    expect((await c.eve.req("PUT", `${at}/rounds/0/games/0`, { score: [15, 9] })).json.confirmed).toBe(false);
    expect((await put([{ court: 1, a: "s0", b: "s2" }])).json.error).toMatch(/has scores/);
    expect((await put([{ court: 2, a: "s0", b: "s1" }, { court: 1, a: "s2", b: "s3" }])).json.ok).toBe(true);
    n = (await load(id)).nights[0];
    expect(n.present).toHaveLength(8);
    expect(n.rounds[0].games.map((g) => [g.court, [g.match!.a, g.match!.b].sort()[0], g.pending?.score])).toEqual([[1, "s2", undefined], [2, "s0", [15, 9]]]);
    expect((await c.org.req("PUT", `${at}/rounds/0`, { games: [{ from: 0, court: 1, a: pairs[0], b: pairs[1] }] })).json.error).toMatch(/which teams meet/);
  });

  it("ladder: courts by ladder position, and the ladder moves after the night", async () => {
    const id = await make({ kind: "ladder", scoring: "sideout", winBy: 2 });
    let l = await load(id);
    expect(l.ladder).toEqual(eight().map((n) => ids[n])); // join order to start
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: eight().slice(0, 7).map((n) => ids[n]) })).json.error).toMatch(/4 or 5/);
    expect((await c.org.req("POST", `/api/leagues/${id}/nights/1/start`, { present: eight().map((n) => ids[n]) })).json.ok).toBe(true);
    l = await load(id);
    const night = l.nights[0];
    expect(night.rounds).toHaveLength(3);
    const top = new Set(night.rounds.flatMap((r) => r.games.filter((g) => g.court === 1).flatMap((g) => [...g.a, ...g.b])));
    expect(top).toEqual(new Set(["ann", "ben", "cat", "dan"].map((n) => ids[n])));
    for (let r = 0; r < 3; r++) await winAll(id, 1, r);
    expect((await c.org.req("PUT", `/api/leagues/${id}/nights/1/status`, { status: "done" })).json.ok).toBe(true);
    l = await load(id);
    // One player from Court 2 moved up, one from Court 1 moved down.
    const after = l.ladder!;
    expect(new Set(after.slice(0, 4))).not.toEqual(top);
    expect(after).toHaveLength(8);
    expect(l.standings.map((r) => r.userId)).toEqual(after);
  });
});
