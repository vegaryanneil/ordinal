import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_TOURNAMENT_ID } from "../src/shared/api";
import type { ClubRole } from "../src/shared/clubs";
import { deletionBlockers } from "./accountDeletion";
import { createApp } from "./app";
import { createUser, findUserByEmail, markEmailVerified } from "./auth";
import { addClubRoles, clubRolesOf, createClub } from "./clubs";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";
import { seedDemo } from "./seed";
import { applyAction, linkPlayer, loadTournament } from "./tournaments";

// Who becomes what: applying to be a Tournament Director, the site owner's
// answer, and the mix of roles a director gives the people in their own club.

const PW = "test-password-1";
const ADDR = { street: "1 Test Way", city: "Austin", state: "TX", postalCode: "78701" };
/** The other details every new tournament needs. */
const DETAILS = { venue: "Test Courts", startDate: "2099-03-06", endDate: "2099-03-07" };
const PEOPLE = ["owner", "ann", "zoe", "bob", "desk", "score", "both", "new"];
let server: Server;
let base: string;
let db: DB;
const ids: Record<string, string> = {};
const c: Record<string, (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>> = {};

beforeAll(async () => {
  db = openDb(":memory:");
  const { app } = createApp(db, { requireAccount: false, mail: new OutboxMailer(db) });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  for (const n of PEOPLE) {
    ids[n] = (await createUser(db, `${n}@example.test`, n[0].toUpperCase() + n.slice(1), PW)).id;
    if (n !== "new") markEmailVerified(db, ids[n]);
    let cookie = "";
    c[n] = async (method, path, body = method === "GET" ? undefined : {}) => {
      const res = await fetch(base + path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      return { status: res.status, json: await res.json().catch(() => null) };
    };
    expect((await c[n]("POST", "/api/auth/login", { email: `${n}@example.test`, password: PW })).status).toBe(200);
  }
  db.prepare("UPDATE users SET site_role = 'owner' WHERE id = ?").run(ids.owner);
});
afterAll(() => server.close());

const about = "Two doubles tournaments a year at the rec center.";
const mailTo = (to: string) => db.prepare("SELECT subject, text FROM email_outbox WHERE to_email = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(to) as { subject: string; text: string } | undefined;
const CLUB = "/api/clubs/river-club";
let tid = "";
let otherTid = "";

describe("applying to be a Tournament Director", () => {
  it("starts everyone as a player who can't create anything", async () => {
    expect((await c.ann("GET", "/api/me")).json).toMatchObject({ siteRole: null, clubs: [], runsEvents: false });
    expect((await c.ann("POST", "/api/tournaments", { name: "Mine", courts: 2, address: ADDR, ...DETAILS })).status).toBe(403);
    expect((await c.ann("POST", "/api/clubs", { name: "Mine", color: "#0f766e" })).status).toBe(403);
  });

  it("takes one application at a time", async () => {
    expect((await c.ann("POST", "/api/applications", { clubName: "R", about })).status).toBe(400);
    expect((await c.ann("POST", "/api/applications", { clubName: "River Club", about: "x".repeat(1001) })).status).toBe(400);
    const sent = await c.ann("POST", "/api/applications", { clubName: " River  Club ", about });
    expect(sent.json.application).toMatchObject({ clubName: "River Club", club: null, status: "pending" });
    expect((await c.ann("POST", "/api/applications", { clubName: "Another", about })).status).toBe(409);
    expect(mailTo("owner@example.test")!.subject).toMatch(/Ann wants to run tournaments/);
    // Still just a player until the owner says yes.
    expect((await c.ann("POST", "/api/tournaments", { name: "Mine", courts: 2, address: ADDR, ...DETAILS })).status).toBe(403);
  });

  it("is answered only by the site owner, once; a yes starts the club", async () => {
    expect((await c.zoe("GET", "/api/admin/applications")).status).toBe(403);
    const list = (await c.owner("GET", "/api/admin/applications")).json.applications;
    expect(list).toEqual([expect.objectContaining({ clubName: "River Club", user: expect.objectContaining({ name: "Ann" }) })]);
    expect((await c.owner("GET", "/api/me")).json.pendingApplications).toBe(1);
    expect((await c.ann("GET", "/api/me")).json.pendingApplications).toBe(undefined);
    const path = `/api/admin/applications/${list[0].id}`;
    expect((await c.ann("POST", path, { approve: true })).status).toBe(403); // not your own
    expect((await c.owner("POST", path, { approve: "yes" })).status).toBe(400);
    expect((await c.owner("POST", path, { approve: true })).json.applications).toEqual([]);
    expect((await c.owner("POST", path, { approve: false })).status).toBe(409);
    expect((await c.ann("GET", "/api/me")).json.clubs).toEqual([expect.objectContaining({ slug: "river-club", roles: ["director", "admin"] })]);
    expect((await c.ann("GET", "/api/me")).json.siteRole).toBe(null); // only in the club, not site-wide
    expect(mailTo("ann@example.test")!.subject).toBe("You're approved: River Club");
    const made = await c.ann("POST", "/api/tournaments", { name: "River Open", courts: 2, address: ADDR, ...DETAILS, club: "river-club" });
    tid = made.json.tournament.id;
    expect(made.json.tournament.role).toBe("director");
    expect((await c.ann("POST", "/api/tournaments", { name: "Loose", courts: 2, address: ADDR, ...DETAILS })).status).toBe(403); // not outside it
  });

  it("can be declined, withdrawn, or put into a club that's already here", async () => {
    await c.zoe("POST", "/api/applications", { clubName: "Zoe's Club", about });
    await c.zoe("DELETE", "/api/applications/mine");
    expect((await c.owner("GET", "/api/admin/applications")).json.applications).toEqual([]);
    await c.zoe("POST", "/api/applications", { clubName: "Zoe's Club", about });
    const id = (await c.owner("GET", "/api/admin/applications")).json.applications[0].id;
    await c.owner("POST", `/api/admin/applications/${id}`, { approve: false, note: "Tell us your venue." });
    expect((await c.zoe("GET", "/api/applications/mine")).json.application).toMatchObject({ status: "declined", note: "Tell us your venue." });
    expect((await c.zoe("GET", "/api/me")).json.clubs).toEqual([]);
    // Third this month; the owner puts them in a club of the owner's choosing.
    createClub(db, ids.owner, { name: "Harbor Club", color: "#be123c" });
    await c.zoe("POST", "/api/applications", { club: "river-club", about });
    const app = (await c.owner("GET", "/api/admin/applications")).json.applications[0];
    expect(app.directors).toEqual(["Ann"]);
    await c.owner("POST", `/api/admin/applications/${app.id}`, { approve: true, club: "harbor-club" });
    expect((await c.zoe("GET", "/api/me")).json.clubs).toEqual([expect.objectContaining({ slug: "harbor-club", roles: ["director"] })]);
    expect((await c.zoe("POST", "/api/applications", { clubName: "Fourth", about })).status).toBe(429);
    otherTid = (await c.zoe("POST", "/api/tournaments", { name: "Harbor Open", courts: 2, address: ADDR, ...DETAILS, club: "harbor-club" })).json.tournament.id;
  });
});

describe("applying while signing up", () => {
  const post = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  const account = { email: "sam@example.test", name: "Sam", password: PW, acceptTerms: true, city: "Austin", state: "TX" };

  it("makes the account and the application together, or neither", async () => {
    for (const application of [{}, { clubName: "S" }, { club: "no-such-club" }, "River Club"]) {
      expect((await post("/api/auth/signup", { ...account, application })).json.ok).toBe(false);
      expect(findUserByEmail(db, account.email)).toBe(undefined);
    }
    expect((await post("/api/auth/signup", { ...account, application: { club: "river-club", about: "" } })).json.ok).toBe(true);
    const waiting = (await c.owner("GET", "/api/admin/applications")).json.applications;
    expect(waiting).toEqual([expect.objectContaining({ clubName: "River Club", about: "", emailConfirmed: false })]);
    expect(clubRolesOf(db, (db.prepare("SELECT id FROM clubs WHERE slug = 'river-club'").get() as { id: string }).id, findUserByEmail(db, account.email)!.id)).toEqual([]);
  });

  it("can't be approved, and doesn't email the owner, until they confirm their email", async () => {
    const id = (await c.owner("GET", "/api/admin/applications")).json.applications[0].id;
    expect((await c.owner("POST", `/api/admin/applications/${id}`, { approve: true })).json.error).toMatch(/confirmed their email/);
    expect(mailTo("owner@example.test")!.subject).not.toMatch(/Sam/);
    const token = /\/verify\/([\w-]+)/.exec(mailTo("sam@example.test")!.text)![1];
    expect((await post("/api/auth/verify", { token, password: account.password })).json.ok).toBe(true);
    expect(mailTo("owner@example.test")!.subject).toMatch(/Sam wants to run tournaments/);
    expect((await c.owner("POST", `/api/admin/applications/${id}`, { approve: true })).json.applications).toEqual([]);
    db.prepare("DELETE FROM club_members WHERE user_id = ?").run(findUserByEmail(db, "sam@example.test")!.id); // the tests below have their own cast
  });

  it("shows club names, and nothing else, to people without an account", async () => {
    const strict = createServer(createApp(db, {}).app);
    await new Promise<void>((r) => strict.listen(0, r));
    const at = `http://localhost:${(strict.address() as AddressInfo).port}`;
    const list = await (await fetch(`${at}/api/applications/clubs`)).json();
    expect(list.clubs).toContainEqual({ slug: "river-club", name: "River Club" });
    expect((await fetch(`${at}/api/clubs/river-club`)).status).toBe(401);
    expect((await fetch(`${at}/api/applications/mine`)).status).toBe(401);
    strict.close();
  });
});

describe("the site owner's list", () => {
  it("is in the order people applied, to the minute", async () => {
    const add = (who: string, at: number) => db.prepare("INSERT INTO director_applications (id, user_id, club_name, about, created_at) VALUES (?, ?, ?, 'x', ?)").run(`t-${who}`, ids[who], who, at);
    const noon = Date.UTC(2026, 11, 24, 12);
    add("score", noon + 60_000);
    add("desk", noon - 86_400_000);
    add("both", noon);
    expect((await c.owner("GET", "/api/admin/applications")).json.applications.map((a: { clubName: string }) => a.clubName)).toEqual(["desk", "both", "score"]);
    db.prepare("DELETE FROM director_applications WHERE id LIKE 't-%'").run();
  });
});

describe("roles inside a club", () => {
  const join = async (who: string, roles: ClubRole[]) => {
    const r = await c.ann("POST", `${CLUB}/invites`, { email: `${who}@example.test`, roles });
    expect(r.json.ok, r.json.error).toBe(true);
    const inv = (await c[who]("GET", "/api/clubs/mine")).json.invites[0];
    expect((await c[who]("POST", `/api/club-invites/pending/${inv.id}/accept`)).status).toBe(200);
  };

  it("lets a Tournament Director give any mix, except Tournament Director", async () => {
    expect((await c.ann("POST", `${CLUB}/invites`, { email: "bob@example.test", roles: ["director"] })).status).toBe(403);
    for (const roles of [[], ["owner"], "admin", undefined]) expect((await c.ann("POST", `${CLUB}/invites`, { email: "bob@example.test", roles })).status).toBe(400);
    await join("desk", ["checkin_desk"]);
    await join("score", ["scorekeeper"]);
    await join("both", ["checkin_desk", "scorekeeper", "admin"]);
    await join("bob", ["player"]);
    expect((await c.both("GET", "/api/me")).json.clubs[0].roles).toEqual(["admin", "checkin_desk", "scorekeeper"]);
    const put = (who: string, target: string, roles: string[]) => c[who]("PUT", `${CLUB}/members/${ids[target]}`, { roles });
    expect((await put("ann", "bob", ["director", "player"])).status).toBe(403);
    expect((await put("ann", "bob", ["co_director", "player"])).json.ok).toBe(true);
    // No one else gives roles, to themselves or anyone.
    for (const who of ["desk", "score", "both", "bob"]) expect((await put(who, who, ["admin", "co_director"])).status).toBe(403);
    // Nor does another club's Tournament Director, here.
    expect((await put("zoe", "bob", ["player"])).status).toBe(403);
    expect((await c.zoe("POST", `${CLUB}/invites`, { email: "zoe@example.test", roles: ["admin"] })).status).toBe(403);
    // Only the site owner makes, or unmakes, a Tournament Director.
    expect((await put("owner", "bob", ["director"])).json.ok).toBe(true);
    expect((await put("ann", "bob", ["player"])).status).toBe(403);
    expect((await c.ann("DELETE", `${CLUB}/members/${ids.bob}`)).status).toBe(403);
    expect((await put("ann", "bob", ["director", "admin"])).json.ok).toBe(true); // their other roles are fine
    expect((await put("owner", "bob", ["co_director"])).json.ok).toBe(true);
    expect((await put("owner", "ann", ["admin"])).json.error).toMatch(/at least one Tournament Director/);
  });

  it("gives each role its own tools and nothing more", async () => {
    const T = `/api/tournaments/${tid}`;
    const made = await c.ann("POST", `${T}/actions`, { type: "createEvent", input: { name: "Singles", startsAt: "", format: "se", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 }, teams: [["P1"], ["P2"]] } });
    expect(made.json.ok, made.json.error).toBe(true);
    const s = loadTournament(db, tid)!.state;
    const match = Object.keys(s.matches)[0];
    const player = Object.keys(s.players)[0];
    const court = s.courts[0].id;
    const act = async (who: string, a: unknown) => (await c[who]("POST", `${T}/actions`, a)).status;
    const get = async (who: string, p: string) => (await c[who]("GET", `${T}${p}`)).status;

    const checkIn = { type: "checkIn", playerIds: [player] };
    const place = { type: "placeOnCourt", matchId: match, courtId: court };
    const score = { type: "submitScore", matchId: match, games: [[11, 4]] };
    // Desk: check-in and the code only.
    expect([await act("desk", checkIn), await get("desk", "/checkin")]).toEqual([200, 200]);
    expect([await act("desk", place), await act("desk", score), await act("desk", { type: "clearResult", matchId: match }), await act("desk", { type: "resetCheckIns" })]).toEqual([403, 403, 403, 403]);
    // Scorekeeper: scores and courts only.
    expect([await act("score", place), await act("score", score), await act("score", { type: "clearResult", matchId: match })]).toEqual([200, 200, 200]);
    expect([await act("score", checkIn), await get("score", "/checkin")]).toEqual([403, 403]);
    // Someone with both gets both.
    expect([await act("both", checkIn), await act("both", score)]).toEqual([200, 200]);
    // None of them reach contact details, money, settings, staff or setup.
    for (const who of ["desk", "score", "both"]) {
      for (const p of ["/registration/admin", "/registration/dashboard", "/registration/export/players", "/roster", "/directors"]) expect([who, p, await get(who, p)]).toEqual([who, p, 403]);
      expect(await act(who, { type: "updateSettings", settings: { restMinutes: 1 } })).toBe(403);
      expect(await act(who, { type: "updateTournament", input: { name: "X" } })).toBe(403);
      expect(await act(who, { type: "removeEvent", eventId: s.events[0].id })).toBe(403);
      expect((await c[who]("GET", `/api/me?tournament=${tid}`)).json.isDirector).toBe(false);
      expect((await c[who]("DELETE", T, { confirmName: "River Open" })).status).toBe(403);
      expect((await c[who]("POST", "/api/tournaments", { name: "X", courts: 1, address: ADDR, ...DETAILS, club: "river-club" })).status).toBe(403);
      // Or anything in another club's tournament.
      expect((await c[who]("GET", `/api/me?tournament=${otherTid}`)).json.roles).toEqual([]);
      expect((await c[who]("POST", `/api/tournaments/${otherTid}/actions`, { type: "dispatchNow" })).status).toBe(403);
    }
    // Members without a hand in running the club see only themselves, not everyone's email.
    expect((await c.desk("GET", CLUB)).json.club.members.map((m: { name: string }) => m.name)).toEqual(["Desk"]);
    expect((await c.both("GET", CLUB)).json.club.members.length).toBeGreaterThan(3); // Club Admin
  });

  it("keeps a player's own scoring when they also work the desk", () => {
    const player = Object.keys(loadTournament(db, tid)!.state.players)[0];
    linkPlayer(db, tid, player, ids.desk);
    const match = Object.keys(loadTournament(db, tid)!.state.matches)[0];
    const ann = { id: ids.ann, name: "Ann", email: "" } as never;
    const desk = { id: ids.desk, name: "Desk", email: "" } as never;
    applyAction(db, tid, ann, { type: "clearResult", matchId: match });
    const r = applyAction(db, tid, desk, { type: "submitScore", matchId: match, games: [[11, 5]] });
    expect(r.state.results[match].submittedByPlayerId).toBe(player); // as a player, so the other team still confirms
    expect(() => applyAction(db, tid, desk, { type: "clearResult", matchId: match })).toThrow(/role/);
  });

  it("staffs a club's tournament from the club, not one event at a time", async () => {
    expect((await c.ann("POST", `/api/tournaments/${tid}/directors`, { email: "zoe@example.test", role: "co_director" })).json.error).toMatch(/club's page/);
    const staff = (await c.ann("GET", `/api/tournaments/${tid}/directors`)).json.directors;
    expect(staff.map((d: { name: string; roles: string[] }) => [d.name, d.roles])).toEqual([
      ["Ann", ["director"]],
      ["Bob", ["co_director"]],
      ["Both", ["checkin_desk", "scorekeeper"]],
      ["Desk", ["checkin_desk"]],
      ["Score", ["scorekeeper"]],
    ]);
  });

  it("asks a club's only Tournament Director to hand over before deleting their account", () => {
    expect(deletionBlockers(db, ids.ann)).toContain("You're the only Tournament Director of River Club. Ask the site owner to add another first.");
    expect(deletionBlockers(db, ids.both)).toEqual([]);
  });
});

describe("random scores", () => {
  it("only work in the demo tournament", async () => {
    await seedDemo(db);
    const owner = { id: ids.owner, name: "Owner", email: "" } as never;
    expect(() => applyAction(db, tid, owner, { type: "simulateOnCourt" })).toThrow(/demo/);
    expect(applyAction(db, DEMO_TOURNAMENT_ID, owner, { type: "simulateOnCourt" }).message).toMatch(/random scores/);
  });
});

describe("databases from before roles could be mixed", () => {
  it("keeps everyone's access, and doesn't let an old invite make a Tournament Director", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ordinal-roles-"));
    const file = join(dir, "old.db");
    try {
      const old = openDb(file);
      for (const n of ["ad", "di", "st"]) await createUser(old, `${n}@example.test`, n, PW);
      const id = (n: string) => findUserByEmail(old, `${n}@example.test`)!.id;
      const add = (o: DatabaseSync, u: string, role: string) => o.prepare("INSERT INTO club_members (club_id, user_id, role, added_at) VALUES ('c1', ?, ?, 0)").run(u, role);
      const who = { ad: id("ad"), di: id("di"), st: id("st") };
      old.exec("INSERT INTO clubs (id, slug, name, color, created_at) VALUES ('c1', 'old', 'Old', '#0f766e', 0)");
      old.exec("ALTER TABLE club_members DROP COLUMN roles");
      old.exec("ALTER TABLE club_invites DROP COLUMN roles");
      add(old, who.ad, "admin");
      add(old, who.di, "director");
      add(old, who.st, "staff");
      old.exec("INSERT INTO club_invites (id, club_id, email, role, token_hash, created_at, expires_at) VALUES ('i1', 'c1', 'x@example.test', 'director', 'h', 0, 0)");
      old.close();
      for (let i = 0; i < 2; i++) {
        const now = openDb(file); // and again, as every restart does
        expect([clubRolesOf(now, "c1", who.ad), clubRolesOf(now, "c1", who.di), clubRolesOf(now, "c1", who.st)]).toEqual([["director", "admin"], ["director"], ["co_director"]]);
        expect(now.prepare("SELECT roles FROM club_invites").get()).toEqual({ roles: "co_director" });
        now.close();
      }
      // The old role column never says more than they have, in case the app is rolled back.
      const again = openDb(file);
      addClubRoles(again, "c1", who.st, ["scorekeeper"]);
      expect(clubRolesOf(again, "c1", who.st)).toEqual(["co_director", "scorekeeper"]);
      expect((again.prepare("SELECT role FROM club_members WHERE user_id = ?").get(who.st) as { role: string }).role).toBe("staff");
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
