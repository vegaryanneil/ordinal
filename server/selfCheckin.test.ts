import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addEvent, addPlayers, emptyTournament } from "../src/engine/tournament";
import { dayInZone, playDay, playDayStart } from "../src/shared/dates";
import { createApp } from "./app";
import { createUser, markEmailVerified } from "./auth";
import { openDb, type DB } from "./db";
import { createDivision, drawDivision } from "./registration";
import { checkInUndrawn, mySelfCheckIns, selfCheckIn, staffCode, startsOn } from "./selfCheckin";
import { checkInWaits } from "../src/engine/checkin";
import { addDirector, applyAction, createTournament, linkedPlayerId, linkPlayer, loadTournament, tick } from "./tournaments";

// Players checking themselves in with the desk's daily code.

const PW = "test-password-1";
const RULES = { gamesToWin: 1, pointsToWin: 11, winBy: 2 } as const;
const ZONE = "America/Chicago";
const ADDRESS = { street: "1 Test St", city: "Austin", state: "TX", postalCode: "78701" };
// Saturday Dec 5, 2026, 8 AM in Austin; Sunday is a day later.
const SAT = Date.parse("2026-12-05T14:00:00Z");
const HOUR = 3_600_000;
const SUN = SAT + 24 * HOUR;
const wrong = (code: string) => (code === "12345" ? "54321" : "12345");

const uid: Record<string, string> = {};
let db: DB;

/** Ann plays Saturday, Ben plays Sunday, Cat isn't playing. */
function weekend(id: string, sat = SAT, sun = SUN) {
  let s = emptyTournament({ id, name: id, venue: "", dates: "", startDate: dayInZone(sat, ZONE), endDate: dayInZone(sun, ZONE), address: ADDRESS, courts: 2 });
  s = addPlayers(s, ["ann", "a2", "ben", "b2"].map((p) => ({ id: p, name: p })));
  s = addEvent(s, { id: "sat", name: "Singles 3.5", startsAt: "", callFrom: sat, format: "se", rules: RULES }, [["ann"], ["a2"]]);
  s = addEvent(s, { id: "sun", name: "Singles 4.0", startsAt: "", callFrom: sun, format: "se", rules: RULES }, [["ben"], ["b2"]]);
  createTournament(db, s);
  addDirector(db, id, uid.td);
  linkPlayer(db, id, "ann", uid.ann);
  linkPlayer(db, id, "ben", uid.ben);
}

beforeAll(async () => {
  db = openDb(":memory:");
  for (const n of ["td", "ann", "ben", "cat"]) {
    const u = await createUser(db, `${n}@example.test`, n, PW);
    markEmailVerified(db, u.id);
    uid[n] = u.id;
  }
  weekend("wk");
});

const mine = (who: string, now: number) => mySelfCheckIns(db, uid[who], now).filter((c) => c.tournamentId === "wk");

describe("which day a bracket starts", () => {
  const dates = { startDate: "2026-12-05", endDate: "2026-12-06" };
  it("uses the start time in the venue's time zone", () => {
    const lateSaturday = Date.parse("2026-12-06T03:00:00Z"); // 9 PM Saturday in Texas, already Sunday in UTC
    expect(startsOn({ name: "", startsAt: "", callFrom: lateSaturday }, "2026-12-05", dates, ZONE)).toBe(true);
    expect(startsOn({ name: "", startsAt: "", callFrom: lateSaturday }, "2026-12-06", dates, ZONE)).toBe(false);
  });
  it("falls back to a day label, then to any day of the tournament", () => {
    const b = (startsAt: string) => ({ name: "", startsAt });
    expect(startsOn(b("Sun 8:00 AM"), "2026-12-06", dates, ZONE)).toBe(true);
    expect(startsOn(b("Sun 8:00 AM"), "2026-12-05", dates, ZONE)).toBe(false);
    expect(startsOn(b(""), "2026-12-05", dates, ZONE)).toBe(true);
    expect(startsOn(b(""), "2026-12-06", dates, ZONE)).toBe(true);
    expect(startsOn(b(""), "2026-12-07", dates, ZONE)).toBe(false);
    expect(startsOn(b(""), "2026-12-05", { startDate: null, endDate: null }, ZONE)).toBe(false);
  });
});

describe("the button", () => {
  it("shows only to people playing that day", () => {
    expect(mine("ann", SAT)).toEqual([{ tournamentId: "wk", brackets: ["Singles 3.5"], checkedInAt: null }]);
    expect(mine("ann", SAT - 24 * HOUR)).toEqual([]);
    expect(mine("ann", SUN)).toHaveLength(1); // her match was never played, so she is still in it
    expect(mine("ann", SUN + 24 * HOUR)).toEqual([]); // the tournament is over
    expect(mine("ben", SAT)).toEqual([]);
    expect(mine("ben", SUN)).toHaveLength(1);
    expect(mine("cat", SAT)).toEqual([]);
    expect(mine("td", SAT)).toEqual([]);
  });
});

describe("the code", () => {
  it("is five digits, stays the same all day, and is separate for each day", () => {
    const sat = staffCode(db, "wk", SAT);
    expect(sat.code).toMatch(/^\d{5}$/);
    expect(staffCode(db, "wk", SAT + 5 * HOUR).code).toBe(sat.code);
    staffCode(db, "wk", SUN);
    expect(db.prepare("SELECT day FROM checkin_codes WHERE tournament_id = 'wk' ORDER BY day").all()).toEqual([{ day: "2026-12-05" }, { day: "2026-12-06" }]);
    expect(staffCode(db, "wk", SAT - 24 * HOUR)).toMatchObject({ code: null, nextDay: "2026-12-05" });
    expect(staffCode(db, "wk", SUN + 24 * HOUR)).toMatchObject({ code: null, nextDay: null });
  });

  it("checks in only the right person, on the right day, with the right code", () => {
    const code = staffCode(db, "wk", SAT).code!;
    expect(() => selfCheckIn(db, "wk", uid.ann, "12", SAT)).toThrow(/5-digit code/);
    expect(() => selfCheckIn(db, "wk", uid.ann, wrong(code), SAT)).toThrow(/isn't right/);
    expect(() => selfCheckIn(db, "wk", uid.ben, code, SAT)).toThrow(/days you play/);
    expect(() => selfCheckIn(db, "wk", uid.cat, code, SAT)).toThrow(/days you play/);
    expect(selfCheckIn(db, "wk", uid.ann, code, SAT).applied).not.toBeNull();
    const players = loadTournament(db, "wk")!.state.players;
    expect(players.ann.checkedInAt).toBe(SAT);
    expect(players.a2.checkedInAt).toBeUndefined();
    expect(mine("ann", SAT + HOUR)[0].checkedInAt).toBe(SAT);
    expect(selfCheckIn(db, "wk", uid.ann, code, SAT + HOUR).applied).toBeNull(); // twice is harmless
  });

  it("asks again the next day, even if yesterday's check-in was never cleared", () => {
    db.prepare("UPDATE tournaments SET state_json = json_set(state_json, '$.players.ben.checkedInAt', ?), version = version + 1 WHERE id = 'wk'").run(SAT);
    expect(mine("ben", SUN)[0].checkedInAt).toBeNull();
    selfCheckIn(db, "wk", uid.ben, staffCode(db, "wk", SUN).code, SUN);
    expect(loadTournament(db, "wk")!.state.players.ben.checkedInAt).toBe(SUN);
  });
});

describe("before the bracket is drawn", () => {
  it("keeps the check-in, shows it to the desk, and carries it into the draw", () => {
    createTournament(db, emptyTournament({ id: "reg", name: "reg", venue: "", dates: "", startDate: "2026-12-05", endDate: "2026-12-05", address: ADDRESS, courts: 1 }));
    const format = { format: "se", rules: RULES } as never;
    createDivision(db, "reg", { name: "Open Singles", teamSize: 1, feeCents: 0, maxTeams: 8, startsAt: "", callFrom: SAT, format } as never, SAT);
    const div = (db.prepare("SELECT id FROM divisions WHERE tournament_id = 'reg'").get() as { id: string }).id;
    const enter = (who: string, state: string) => {
      db.prepare("INSERT INTO entries (id, division_id, state, created_at) VALUES (?, ?, ?, 0)").run(`e-${who}`, div, state);
      db.prepare("INSERT INTO entry_members (id, entry_id, role, user_id, status) VALUES (?, ?, 'captain', ?, 'accepted')").run(`m-${who}`, `e-${who}`, uid[who]);
    };
    enter("ann", "active");
    enter("ben", "active");
    enter("cat", "waitlisted");
    const code = staffCode(db, "reg", SAT).code;
    expect(() => selfCheckIn(db, "reg", uid.cat, code, SAT)).toThrow(/days you play/);
    expect(selfCheckIn(db, "reg", uid.ann, code, SAT).applied).toBeNull();
    // The desk sees who's signed up (not the waitlist) and can check them in or undo it by hand.
    const list = () => staffCode(db, "reg", SAT).undrawn.map((p) => [p.name, p.brackets, !!p.checkedInAt]);
    expect(list()).toEqual([["ann", ["Open Singles"], true], ["ben", ["Open Singles"], false]]);
    checkInUndrawn(db, "reg", uid.ben, true, SAT);
    expect(mySelfCheckIns(db, uid.ben, SAT).find((c) => c.tournamentId === "reg")?.checkedInAt).toBe(SAT);
    checkInUndrawn(db, "reg", uid.ben, false, SAT);
    expect(list()[1][2]).toBe(false);
    expect(() => checkInUndrawn(db, "reg", uid.cat, true, SAT)).toThrow(/isn't signed up/);
    drawDivision(db, "reg", div, SAT + HOUR);
    const players = loadTournament(db, "reg")!.state.players;
    expect(players[linkedPlayerId(db, "reg", uid.ann)!].checkedInAt).toBe(SAT);
    expect(players[linkedPlayerId(db, "reg", uid.ben)!].checkedInAt).toBeUndefined();
    expect(staffCode(db, "reg", SAT).undrawn).toEqual([]);
  });

  it("clears with the desk's Clear all check-ins", () => {
    db.prepare("INSERT INTO self_checkins VALUES ('reg', ?, '2026-12-05', ?)").run(uid.cat, SAT);
    addDirector(db, "reg", uid.td);
    applyAction(db, "reg", { id: uid.td, name: "td", email: "" } as never, { type: "resetCheckIns" }, SAT);
    expect(db.prepare("SELECT COUNT(*) AS n FROM self_checkins WHERE tournament_id = 'reg'").get()).toEqual({ n: 0 });
  });
});

describe("a new day", () => {
  const TD = () => ({ id: uid.td, name: "td", email: "" }) as never;
  const act = (id: string, action: unknown, now: number) => applyAction(db, id, TD(), action, now);
  const today = (who: string, now: number) => mySelfCheckIns(db, uid[who], now).find((c) => c.tournamentId === "long");
  const score = (matchId: string, now: number) => act("long", { type: "submitScore", matchId, games: [[11, 3]] }, now);

  it("starts at 3 AM at the venue", () => {
    const at = (iso: string) => Date.parse(iso);
    expect(playDay(at("2026-12-06T08:59:00Z"), ZONE)).toBe("2026-12-05"); // 2:59 AM Sunday
    expect(playDay(at("2026-12-06T09:00:00Z"), ZONE)).toBe("2026-12-06");
    expect(playDayStart(SAT, ZONE)).toBe(at("2026-12-05T09:00:00Z"));
    expect(playDayStart(at("2026-12-06T08:59:00Z"), ZONE)).toBe(at("2026-12-05T09:00:00Z"));
  });

  it("restarts check-ins, and lets people still playing check in again with a new code", () => {
    // Four singles players, single elimination, starting Saturday and finishing Sunday. Ann and Ben are drawn apart.
    let s = emptyTournament({ id: "long", name: "long", venue: "", dates: "", startDate: "2026-12-05", endDate: "2026-12-06", address: ADDRESS, courts: 2 });
    s = addPlayers(s, ["ann", "ben", "cy", "di"].map((p) => ({ id: p, name: p })));
    s = addEvent(s, { id: "e", name: "Open", startsAt: "", callFrom: SAT, format: "se", rules: RULES }, [["ann"], ["ben"], ["cy"], ["di"]]);
    createTournament(db, { ...s, settings: { ...s.settings, requireCheckIn: true, autoDispatch: false } });
    addDirector(db, "long", uid.td);
    linkPlayer(db, "long", "ann", uid.ann);
    linkPlayer(db, "long", "ben", uid.ben);
    act("long", { type: "checkIn", playerIds: ["ann", "ben", "cy", "di"] }, SAT);
    // One semifinal is played Saturday: whoever wins it plays on, the loser is out.
    const semi = Object.values(loadTournament(db, "long")!.state.matches).find((m) => m.round === 1 && m.a.kind === "team" && [m.a, m.b].some((x) => x.kind === "team" && loadTournament(db, "long")!.state.teams[x.teamId].playerIds[0] === "ann"))!;
    score(semi.id, SAT + HOUR);
    const loaded = () => loadTournament(db, "long")!.state;
    const annWon = semi.a.kind === "team" && loaded().teams[semi.a.teamId].playerIds[0] === "ann";

    // 1 AM: still Saturday's play, so nobody is dropped.
    tick(db, "long", SAT + 17 * HOUR);
    expect(loaded().players.cy.checkedInAt).toBe(SAT);
    // Past 3 AM: everyone starts over, and nobody is chased until the desk opens.
    const morning = SUN - 4 * HOUR;
    tick(db, "long", morning);
    expect(Object.values(loaded().players).some((p) => p.checkedInAt)).toBe(false);
    expect(checkInWaits(loaded(), morning)).toEqual([]);

    expect(!!today("ann", SUN)).toBe(annWon);
    expect(today("ben", SUN)).toMatchObject({ checkedInAt: null }); // hasn't played yet
    expect(selfCheckIn(db, "long", uid.ben, staffCode(db, "long", SUN).code, SUN).entry.checkedInAt).toBe(SUN);
    expect(db.prepare("SELECT COUNT(*) AS n FROM checkin_codes WHERE tournament_id = 'long'").get()).toEqual({ n: 1 }); // Saturday's was never asked for
    expect(checkInWaits(loaded(), SUN)).toHaveLength(1);
    // The tournament ends Sunday, so no check-in on Monday even with matches left.
    expect(today("ben", SUN + 24 * HOUR)).toBeUndefined();
    expect(staffCode(db, "long", SUN + 24 * HOUR).code).toBeNull();
  });

  it("lets the desk check people in even if yesterday's check-ins weren't dropped yet", () => {
    act("long", { type: "checkIn", playerIds: ["cy"] }, SUN + 24 * HOUR);
    act("long", { type: "checkIn", playerIds: ["cy"] }, SUN + 48 * HOUR);
    expect(loadTournament(db, "long")!.state.players.cy.checkedInAt).toBe(SUN + 48 * HOUR);
  });
});

describe("start times", () => {
  const event = () => loadTournament(db, "wk")!.state.events.find((e) => e.id === "sun")!;
  const set = (change: object, now = SAT) => applyAction(db, "wk", { id: uid.td, name: "td", email: "" } as never, { type: "setEventSchedule", eventId: "sun", ...change }, now);
  it("move the label players see and the day they can check in", () => {
    set({ callFrom: SAT + 3 * HOUR });
    expect(event().startsAt).toBe("Sat 11:00 AM"); // the venue's time, wherever the server is
    expect(mine("ben", SAT)).toHaveLength(1);
    set({ callFrom: null });
    expect(event()).toMatchObject({ startsAt: "" });
    expect(event().callFrom).toBeUndefined();
    set({ startNow: true }, SUN);
    expect(event()).toMatchObject({ callFrom: SUN, startsAt: "Sun 8:00 AM" });
  });
  it("can't be changed by players", () => {
    expect(() => applyAction(db, "wk", { id: uid.ann, name: "ann", email: "" } as never, { type: "setEventSchedule", eventId: "sun", callFrom: SAT }, SAT)).toThrow();
  });
});

describe("over HTTP", () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    weekend("now", Date.now(), Date.now() + 48 * HOUR);
    server = createServer(createApp(db, { requireAccount: false }).app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server?.close());
  const as = async (who: string | null) => {
    let cookie = "";
    const req = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      return { status: res.status, text: await res.clone().text(), json: (await res.json()) as any };
    };
    if (who) await req("POST", "/api/auth/login", { email: `${who}@example.test`, password: PW });
    return req;
  };

  it("gives the code to staff only, and checks a player in live", async () => {
    const [td, ann, anon] = await Promise.all([as("td"), as("ann"), as(null)]);
    const code = (await td("GET", "/api/tournaments/now/checkin")).json.today.code as string;
    expect(code).toMatch(/^\d{5}$/);
    expect((await ann("GET", "/api/tournaments/now/checkin")).status).toBe(403);
    expect((await ann("POST", "/api/tournaments/now/checkin", { userId: uid.ann })).status).toBe(403);
    for (const path of ["/api/tournaments/now", "/api/my/check-ins"]) expect((await ann("GET", path)).text).not.toContain(`"${code}"`);
    expect((await anon("GET", "/api/my/check-ins")).json.checkIns).toEqual([]);
    expect((await anon("POST", "/api/tournaments/now/self-check-in", { code })).status).toBe(401);
    expect((await ann("POST", "/api/tournaments/now/self-check-in", { code })).json.checkIn.checkedInAt).toBeGreaterThan(0);
  });

  it("lets a co-director check players in by hand", async () => {
    addDirector(db, "now", uid.cat, "co_director");
    const cat = await as("cat");
    expect((await cat("GET", "/api/tournaments/now/checkin")).json.today.code).toMatch(/^\d{5}$/);
    const r = await cat("POST", "/api/tournaments/now/actions", { type: "checkIn", playerIds: ["a2"], checkedIn: true });
    expect(r.json.state.players.a2.checkedInAt).toBeGreaterThan(0);
  });

  it("stops repeated guesses", async () => {
    const ben = await as("ben");
    const tries = [];
    for (let i = 0; i < 11; i++) tries.push((await ben("POST", "/api/tournaments/now/self-check-in", { code: "00000" })).status);
    expect(tries.at(-1)).toBe(429);
  });
});
