import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { Resolver } from "../src/engine/resolve";
import { addEvent, addPlayers, emptyTournament } from "../src/engine/tournament";
import type { TournamentState } from "../src/engine/types";
import { TERMS_VERSION } from "../src/shared/legal";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { addDirector, createTournament, linkPlayer, updateTournamentInfo } from "./tournaments";

const ADDR = { street: "1 Test Way", city: "Austin", state: "TX", postalCode: "78701" };
/** The other details every new tournament needs. */
const DETAILS = { venue: "Test Courts", startDate: "2099-03-06", endDate: "2099-03-07" };

// End-to-end API tests against a real HTTP server and an in-memory database.

const TID = "t1";
const PW = "test-password-1";
let server: Server;
let base: string;
let db: DB;

/** Tiny fetch wrapper that keeps a cookie, like a browser would. */
class Client {
  cookie = "";
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  }
  login(email: string) {
    return this.req("POST", "/api/auth/login", { email, password: PW });
  }
  act(action: unknown) {
    return this.req("POST", `/api/tournaments/${TID}/actions`, action);
  }
}

function fixture(): TournamentState {
  let s = emptyTournament({ id: TID, name: "Test", venue: "", dates: "", courts: 2 });
  s = addPlayers(s, [1, 2, 3, 4].map((i) => ({ id: `p${i}`, name: `Player ${i}` })));
  s = addEvent(s, { id: "e", name: "Doubles", startsAt: "", format: "se", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 } }, [
    ["p1", "p2"],
    ["p3", "p4"],
  ]);
  return s;
}

const MATCH = "e-m1";

beforeAll(async () => {
  db = openDb(":memory:");
  createTournament(db, fixture());
  const director = await createUser(db, "td@example.test", "Director", PW);
  const alice = await createUser(db, "alice@example.test", "Alice", PW);
  const carol = await createUser(db, "carol@example.test", "Carol", PW);
  await createUser(db, "mallory@example.test", "Mallory", PW);
  addDirector(db, TID, director.id);
  linkPlayer(db, TID, "p1", alice.id);
  linkPlayer(db, TID, "p3", carol.id);
  const { app, hub } = createApp(db, { requireAccount: false });
  server = createServer(app);
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
});

describe("auth", () => {
  it("rejects a wrong password and accepts the right one", async () => {
    const c = new Client();
    expect((await c.req("POST", "/api/auth/login", { email: "alice@example.test", password: "nope-nope" })).status).toBe(401);
    expect(c.cookie).toBe("");
    const ok = await c.login("alice@example.test");
    expect(ok.status).toBe(200);
    expect(c.cookie).toMatch(/^cs_session=/);
    const me = await c.req("GET", `/api/me?tournament=${TID}`);
    expect(me.json).toMatchObject({ user: { email: "alice@example.test" }, isDirector: false, playerId: "p1" });
  });

  it("logs out", async () => {
    const c = new Client();
    await c.login("alice@example.test");
    await c.req("POST", "/api/auth/logout", {});
    const me = await c.req("GET", `/api/me?tournament=${TID}`);
    expect(me.json.user).toBeNull();
  });

  it("validates sign-up and refuses duplicate emails", async () => {
    const c = new Client();
    expect((await c.req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "bad", name: "X", password: "longenough" })).status).toBe(400);
    expect((await c.req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "x@example.test", name: "X", password: "short" })).status).toBe(400);
    expect((await c.req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "ALICE@example.test", name: "X", password: "longenough" })).status).toBe(409);
  });

  it("tells the app who runs events (for the director guide)", async () => {
    const td = new Client();
    await td.login("td@example.test");
    expect((await td.req("GET", "/api/me")).json.runsEvents).toBe(true);
    const player = new Client();
    await player.login("alice@example.test");
    expect((await player.req("GET", "/api/me")).json.runsEvents).toBe(false);
    expect((await new Client().req("GET", "/api/me")).json.runsEvents).toBe(false);
  });

  it("asks new accounts to agree to the Terms, and records which version", async () => {
    const c = new Client();
    const refused = await c.req("POST", "/api/auth/signup", { email: "terms@example.test", name: "Tess", password: "longenough" });
    expect(refused.status).toBe(400);
    expect(refused.json.error).toMatch(/Terms of Service/);
    expect((await c.req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "terms@example.test", name: "Tess", password: "longenough" })).status).toBe(200);
    const row = db.prepare("SELECT terms_version, terms_accepted_at FROM users WHERE email = ?").get("terms@example.test") as { terms_version: string; terms_accepted_at: number };
    expect(row.terms_version).toBe(TERMS_VERSION);
    expect(row.terms_accepted_at).toBeGreaterThan(0);
  });
});

describe("permissions", () => {
  it("lets anyone read but only signed-in users act", async () => {
    const anon = new Client();
    expect((await anon.req("GET", `/api/tournaments/${TID}`)).status).toBe(200);
    expect((await anon.act({ type: "confirmScore", matchId: MATCH })).status).toBe(401);
  });

  it("blocks users who aren't linked to a player", async () => {
    const m = new Client();
    await m.login("mallory@example.test");
    const r = await m.act({ type: "submitScore", matchId: MATCH, games: [[11, 0]] });
    expect(r.status).toBe(403);
  });

  it("keeps director tools away from players", async () => {
    const a = new Client();
    await a.login("alice@example.test");
    for (const action of [{ type: "dispatchNow" }, { type: "resetDemo" }, { type: "clearResult", matchId: MATCH }]) {
      expect((await a.act(action)).status).toBe(403);
    }
    expect((await a.req("GET", `/api/tournaments/${TID}/roster`)).status).toBe(403);
  });

  it("rejects non-JSON and cross-site writes", async () => {
    const a = new Client();
    await a.login("alice@example.test");
    const form = await a.req("POST", `/api/tournaments/${TID}/actions`, "type=dispatchNow", { "content-type": "application/x-www-form-urlencoded" });
    expect(form.status).toBe(415);
    const xsite = await a.req("POST", `/api/tournaments/${TID}/actions`, { type: "dispatchNow" }, { origin: "https://evil.example" });
    expect(xsite.status).toBe(403);
  });

  it("validates input", async () => {
    const a = new Client();
    await a.login("alice@example.test");
    expect((await a.act({ type: "submitScore", matchId: MATCH, games: "11-0" })).status).toBe(400);
    expect((await a.act({ type: "submitScore", matchId: "nope", games: [[11, 0]] })).status).toBe(404);
    expect((await a.act({ type: "submitScore", matchId: MATCH, games: [[11, 10]] })).json.error).toMatch(/won by 2/);
    const td = new Client();
    await td.login("td@example.test");
    expect((await td.act({ type: "createEvent", input: { name: "", teams: [] } })).status).toBe(400);
    expect((await td.act({ type: "updateSettings", settings: { restMinutes: -5 } })).status).toBe(400);
  });
});

describe("score workflow over the API", () => {
  it("player submits, own team can't confirm, opponent confirms; changes are broadcast and audited", async () => {
    const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?tournament=${TID}`);
    const messages: { version: number; state: TournamentState }[] = [];
    ws.on("message", (d) => messages.push(JSON.parse(String(d))));
    await new Promise((r) => ws.on("open", r));

    const a = new Client();
    await a.login("alice@example.test");
    const sub = await a.act({ type: "submitScore", matchId: MATCH, games: [[11, 6]] });
    expect(sub.status).toBe(200);
    expect(new Resolver(sub.json.state).view(MATCH).status).toBe("awaiting_confirm");

    expect((await a.act({ type: "confirmScore", matchId: MATCH })).status).toBe(400);

    const c = new Client();
    await c.login("carol@example.test");
    const conf = await c.act({ type: "confirmScore", matchId: MATCH });
    expect(conf.status).toBe(200);
    const v = new Resolver(conf.json.state).view(MATCH);
    expect(v.status).toBe("final");
    expect(v.winner).toBe("e-t1");
    expect(conf.json.version).toBe(sub.json.version + 1);

    await new Promise((r) => setTimeout(r, 50));
    ws.close();
    expect(messages.map((m) => m.version)).toEqual([sub.json.version, conf.json.version]);

    const rows = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE tournament_id = ? AND ok = 1").get(TID) as { n: number };
    expect(rows.n).toBeGreaterThanOrEqual(2);
  });

  it("director can correct a final score", async () => {
    const td = new Client();
    await td.login("td@example.test");
    const r = await td.act({ type: "submitScore", matchId: MATCH, games: [[4, 11]] });
    expect(r.status).toBe(200);
    expect(new Resolver(r.json.state).view(MATCH).winner).toBe("e-t2");
  });
});

describe("claim codes", () => {
  it("only directors see codes, and a code links a new account to its player once", async () => {
    const td = new Client();
    await td.login("td@example.test");
    const roster = await td.req("GET", `/api/tournaments/${TID}/roster`);
    expect(roster.status).toBe(200);
    const p2 = roster.json.find((r: { playerId: string }) => r.playerId === "p2");
    expect(p2.claimCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    // codes never appear in the public tournament document
    const pub = await new Client().req("GET", `/api/tournaments/${TID}`);
    expect(JSON.stringify(pub.json)).not.toContain(p2.claimCode);

    const bob = new Client();
    const s = await bob.req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX",
      email: "bob@example.test",
      name: "Bob",
      password: PW,
      claimCode: p2.claimCode.toLowerCase().replace("-", ""),
      tournamentId: TID,
    });
    expect(s.json.claimError).toBeNull();
    expect((await bob.req("GET", `/api/me?tournament=${TID}`)).json.playerId).toBe("p2");

    const eve = new Client();
    const e = await eve.req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "eve@example.test", name: "Eve", password: PW, claimCode: p2.claimCode, tournamentId: TID });
    expect(e.json.claimError).toMatch(/already linked/);
  });
});

describe("many tournaments", () => {
  /** Signed-in client per account (reused, so the login rate limit isn't hit); site roles set directly in the database. */
  const clients = new Map<string, Client>();
  async function as(email: string) {
    if (!clients.has(email)) {
      const c = new Client();
      await c.login(email);
      clients.set(email, c);
    }
    return clients.get(email)!;
  }
  const siteRole = (email: string, role: string | null) => db.prepare("UPDATE users SET site_role = ? WHERE email = ?").run(role, email);

  it("only Tournament Directors and owners create tournaments; the creator leads it", async () => {
    const anon = new Client();
    expect((await anon.req("POST", "/api/tournaments", { name: "X", venue: "", dates: "", courts: 2 })).status).toBe(401);
    const m = await as("mallory@example.test");
    expect((await m.req("POST", "/api/tournaments", { name: "X", venue: "", dates: "", courts: 2 })).status).toBe(403);

    siteRole("mallory@example.test", "director");
    expect((await m.req("POST", "/api/tournaments", { name: "", courts: 2 })).status).toBe(400);
    expect((await m.req("POST", "/api/tournaments", { name: "Big", venue: "", dates: "", courts: 500 })).status).toBe(400);
    // Every tournament needs a complete address.
    const noAddress = await m.req("POST", "/api/tournaments", { name: "Nowhere", courts: 2 });
    expect([noAddress.status, noAddress.json.error]).toEqual([400, "Add the tournament's address."]);
    for (const [address, error] of [
      [{ ...ADDR, street: " " }, "Add the street address."],
      [{ ...ADDR, city: "" }, "Add the city."],
      [{ ...ADDR, state: "ZZ" }, "Choose the state."],
      [{ ...ADDR, postalCode: "7870" }, "Enter a 5-digit ZIP code."],
    ] as const)
      expect((await m.req("POST", "/api/tournaments", { name: "Nowhere", courts: 2, address })).json.error).toBe(error);
    // And a venue and dates; blanks and spaces don't count.
    const full = { name: "Nowhere", courts: 2, address: ADDR, ...DETAILS };
    for (const [gap, error] of [
      [{ venue: undefined }, "Add the venue name."],
      [{ venue: "  " }, "Add the venue name."],
      [{ startDate: undefined, endDate: undefined }, "Choose the first and last day."],
      [{ startDate: "", endDate: "" }, "Choose the first and last day."],
    ] as const)
      expect((await m.req("POST", "/api/tournaments", { ...full, ...gap })).json.error).toBe(error);
    const made = await m.req("POST", "/api/tournaments", { address: ADDR, ...DETAILS, name: "Mallory Open", courts: 3 });
    expect(made.json.ok).toBe(true);
    const id = made.json.tournament.id as string;
    expect(id).toMatch(/^mallory-open-[0-9a-f]{6}$/);

    const t = await m.req("GET", `/api/tournaments/${id}`);
    expect(t.json.state).toMatchObject({ name: "Mallory Open", venue: "Test Courts", startDate: "2099-03-06", endDate: "2099-03-07" });
    expect(t.json.state.courts).toHaveLength(3);
    expect((await m.req("GET", `/api/me?tournament=${id}`)).json).toMatchObject({ role: "director", siteRole: "director", isDirector: true });
    expect((await m.req("GET", `/api/me?tournament=${TID}`)).json.isDirector).toBe(false);

    const list = (await m.req("GET", "/api/tournaments")).json as { id: string; role: string | null }[];
    expect(list[0]).toMatchObject({ id, role: "director" });
    expect(list.find((x) => x.id === TID)?.role).toBe(null);

    const edit = (c: Client, input: unknown) => c.req("POST", `/api/tournaments/${id}/actions`, { type: "updateTournament", input });
    const alice = await as("alice@example.test");
    expect((await edit(alice, { name: "Hacked" })).status).toBe(403);
    const ok = await edit(m, { name: "Mallory Classic", courts: 5 });
    expect(ok.json.state.name).toBe("Mallory Classic");
    expect(ok.json.state.courts.map((c: { name: string }) => c.name)).toEqual(["Court 1", "Court 2", "Court 3", "Court 4", "Court 5"]);
    expect((await edit(m, { courts: 2 })).json.state.courts).toHaveLength(2);
    expect(t.json.state.address).toEqual(ADDR);
    // Editing keeps the address unless a new one is sent, and checks the new one.
    expect((await edit(m, { address: { ...ADDR, postalCode: "" } })).json.error).toBe("Enter a 5-digit ZIP code.");
    const moved = await edit(m, { address: { street: " 9  Elm St ", city: "El  Paso", state: "tx", postalCode: "79901-1234" } });
    expect(moved.json.state.address).toEqual({ street: "9 Elm St", city: "El Paso", state: "TX", postalCode: "79901-1234" });
    expect((await edit(m, { courts: 0 })).status).toBe(400);
    expect((await m.req("POST", `/api/tournaments/${id}/actions`, { type: "resetDemo" })).status).toBe(400);
  });

  it("won't drop a court that has a match on it", () => {
    const s = { ...fixture(), assignments: { [MATCH]: { matchId: MATCH, courtId: "c2", at: 0 } } } as unknown as TournamentState;
    expect(() => updateTournamentInfo(s, { courts: 1 })).toThrow(/Court 2 has a match/);
    expect(updateTournamentInfo(s, { courts: 3 }).courts.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
  });

  it("limits each role: co-directors run the day, Tournament Directors manage it, owners assign directors", async () => {
    siteRole("mallory@example.test", "director");
    const m = await as("mallory@example.test"); // Tournament Director
    const id = (await m.req("POST", "/api/tournaments", { address: ADDR, ...DETAILS, name: "Role Cup", courts: 2 })).json.tournament.id;
    const T = `/api/tournaments/${id}`;

    // A Tournament Director adds a co-director, but can't make anyone a Tournament Director.
    expect((await m.req("POST", `${T}/directors`, { email: "nobody@example.test", role: "co_director" })).status).toBe(404);
    expect((await m.req("POST", `${T}/directors`, { email: "carol@example.test", role: "director" })).status).toBe(403);
    const added = await m.req("POST", `${T}/directors`, { email: "Carol@Example.test", role: "co_director" });
    expect(added.json.directors.map((x: { name: string; role: string }) => [x.name, x.role])).toEqual([
      ["Mallory", "director"],
      ["Carol", "co_director"],
    ]);

    const carol = await as("carol@example.test"); // Co-Tournament Director
    expect((await carol.req("GET", `/api/me?tournament=${id}`)).json).toMatchObject({ role: "co_director", isDirector: true });
    const act = (c: Client, a: unknown) => c.req("POST", `${T}/actions`, a);
    // Co-director CAN: brackets, courts, play settings, roster, registration desk
    const ev = await act(carol, { type: "createEvent", input: { name: "Day One", startsAt: "", format: "se", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 }, teams: [["A"], ["B"]] } });
    expect(ev.json.ok).toBe(true);
    expect((await act(carol, { type: "updateSettings", settings: { restMinutes: 5 } })).json.ok).toBe(true);
    expect((await act(carol, { type: "dispatchNow" })).json.ok).toBe(true);
    expect((await carol.req("GET", `${T}/roster`)).status).toBe(200);
    expect((await carol.req("GET", `${T}/registration/admin`)).json.ok).toBe(true);
    expect((await carol.req("GET", `${T}/directors`)).json.ok).toBe(true);
    // ...CAN'T: delete brackets, edit the tournament, set up registration, refund, manage staff, delete
    expect((await act(carol, { type: "removeEvent", eventId: ev.json.message })).status).toBe(403);
    expect((await act(carol, { type: "updateTournament", input: { name: "Carol Cup" } })).status).toBe(403);
    expect((await carol.req("PUT", `${T}/registration/settings`, { open: true })).status).toBe(403);
    expect((await carol.req("POST", `${T}/registration/divisions`, { name: "X" })).status).toBe(403);
    expect((await carol.req("POST", `${T}/registration/entries/whatever/admin`, { action: "withdraw" })).status).toBe(403);
    expect((await carol.req("POST", `${T}/directors`, { email: "alice@example.test", role: "co_director" })).status).toBe(403);
    expect((await carol.req("DELETE", T, { confirmName: "Role Cup" })).status).toBe(403);

    // Players and the public can't reach staff tools
    const alice = await as("alice@example.test");
    for (const c of [alice, new Client()]) {
      expect((await c.req("GET", `${T}/directors`)).status).toBeGreaterThanOrEqual(401);
      expect((await c.req("GET", `${T}/roster`)).status).toBeGreaterThanOrEqual(401);
      expect((await c.req("GET", `${T}/registration/admin`)).status).toBeGreaterThanOrEqual(401);
    }

    // The Tournament Director can delete brackets; Tournament Directors (themselves included) are the owner's to change
    expect((await act(m, { type: "removeEvent", eventId: ev.json.message })).json.ok).toBe(true);
    const mallory = added.json.directors.find((x: { name: string }) => x.name === "Mallory").userId;
    const carolId = added.json.directors.find((x: { name: string }) => x.name === "Carol").userId;
    expect((await m.req("DELETE", `${T}/directors/${mallory}`, {})).status).toBe(403);

    // The owner controls any tournament and assigns Tournament Directors
    siteRole("td@example.test", "owner");
    const owner = await as("td@example.test");
    expect((await owner.req("GET", `/api/me?tournament=${id}`)).json).toMatchObject({ role: "owner", siteRole: "owner" });
    expect((await act(owner, { type: "updateTournament", input: { dates: "June" } })).json.ok).toBe(true);
    const promoted = await owner.req("POST", `${T}/directors`, { email: "carol@example.test", role: "director" });
    expect(promoted.json.directors.find((x: { userId: string }) => x.userId === carolId).role).toBe("director");
    expect((await owner.req("DELETE", `${T}/directors/${mallory}`, {})).json.ok).toBe(true); // Carol still leads
    expect((await m.req("GET", `/api/me?tournament=${id}`)).json.role).toBe(null);
  });

  it("only the owner sees users and changes site roles; the last owner stays", async () => {
    siteRole("td@example.test", "owner");
    const owner = await as("td@example.test");
    const alice = await as("alice@example.test");
    expect((await alice.req("GET", "/api/admin/users")).status).toBe(403);
    const users = (await owner.req("GET", "/api/admin/users?q=alice")).json.users as { id: string; email: string; tournaments: { role: string }[] }[];
    expect(users.map((u) => u.email)).toEqual(["alice@example.test"]);
    expect(users[0].tournaments.map((t) => t.role)).toContain("player");

    const aliceId = users[0].id;
    expect((await alice.req("PUT", `/api/admin/users/${aliceId}`, { siteRole: "owner" })).status).toBe(403);
    // Tournament Directors come from an approved application, not from here.
    expect((await owner.req("PUT", `/api/admin/users/${aliceId}`, { siteRole: "director" })).status).toBe(400);
    expect((await alice.req("GET", "/api/me")).json.siteRole).toBe(null);
    expect((await owner.req("PUT", `/api/admin/users/${aliceId}`, { siteRole: "none" })).json.ok).toBe(true);
    expect((await alice.req("POST", "/api/tournaments", { name: "Nope", venue: "", dates: "", courts: 1 })).status).toBe(403);

    const ownerId = (await owner.req("GET", "/api/me")).json.user.id;
    expect((await owner.req("PUT", `/api/admin/users/${ownerId}`, { siteRole: "none" })).status).toBe(400);
  });

  it("deletes a tournament only with its exact name, and only for its leads", async () => {
    siteRole("mallory@example.test", "director");
    const m = await as("mallory@example.test");
    const id = (await m.req("POST", "/api/tournaments", { address: ADDR, ...DETAILS, name: "Short Lived", courts: 1 })).json.tournament.id;
    const alice = await as("alice@example.test");
    expect((await alice.req("DELETE", `/api/tournaments/${id}`, { confirmName: "Short Lived" })).status).toBe(403);
    expect((await m.req("DELETE", `/api/tournaments/${id}`, { confirmName: "short" })).status).toBe(400);
    expect((await m.req("DELETE", `/api/tournaments/${id}`, { confirmName: "Short Lived" })).json.ok).toBe(true);
    expect((await m.req("GET", `/api/tournaments/${id}`)).status).toBe(404);
  });
});
