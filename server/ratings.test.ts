import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OrsHistoryPage, RatingsMe } from "../src/shared/api";
import { createApp } from "./app";
import { findUserByEmail } from "./auth";
import { openDb, type DB } from "./db";
import { recomputeRatings, RatingService, setDupr } from "./ratings";
import { DEMO_ACCOUNTS, DEMO_STAFF, seedDemo, seedDemoStaff, seedRegistration, seedSamples } from "./seed";
import { linkPlayer } from "./tournaments";

// ORS end to end: ratings rebuilt from the demo and sample tournaments.

let db: DB;
let server: Server;
let base: string;
const isaac = DEMO_ACCOUNTS.find((a) => a.email.startsWith("isaac"))!;

async function req(method: string, path: string, body?: unknown, cookie = "") {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json(), cookie: res.headers.get("set-cookie")?.split(";")[0] ?? cookie };
}

beforeAll(async () => {
  db = openDb(":memory:");
  await seedDemo(db);
  await seedRegistration(db);
  await seedDemoStaff(db);
  await seedSamples(db);
  const made = createApp(db, { requireAccount: false, ratingDelayMs: 0 });
  server = createServer(made.app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server?.close());

describe("Ordinal Rating System", () => {
  it("rates every final match, following linked players across tournaments", async () => {
    const rated = recomputeRatings(db);
    expect(rated).toBeGreaterThan(20);
    const login = await req("POST", "/api/auth/login", { email: isaac.email, password: isaac.password });
    const me = (await req("GET", "/api/ratings/me", undefined, login.cookie)).json as RatingsMe & { ok: boolean };
    expect(me.ok).toBe(true);
    expect(me.doubles?.matches).toBeGreaterThan(0);
    // Isaac played in the demo (Winter Smash) and in Fall Classic: both show in his history
    expect(new Set(me.history.map((h) => h.tournament))).toEqual(new Set(["Winter Smash Open", "Fall Classic", "Turkey Trot Doubles"]));
    for (const h of me.history) {
      expect(h.after).toBeCloseTo(h.before + h.change, 3);
      if (!h.counted) expect(h.change).toBe(0);
    }
    // History runs newest first, and each match starts where the previous one ended
    const doubles = me.history.filter((h) => h.kind === "doubles").reverse();
    for (let i = 1; i < doubles.length; i++) expect(doubles[i].before).toBeCloseTo(doubles[i - 1].after, 3);
    expect(doubles[0].before).toBe(3.5); // no DUPR entered: default start
  });

  it("uses a self-reported DUPR as the starting point", async () => {
    const login = await req("POST", "/api/auth/login", { email: isaac.email, password: isaac.password });
    const bad = await req("PUT", "/api/ratings/me/dupr", { doubles: 9.2 }, login.cookie);
    expect(bad.status).toBe(400);
    const badId = await req("PUT", "/api/ratings/me/dupr", { id: "not valid!" }, login.cookie);
    expect(badId.status).toBe(400);
    const ok = await req("PUT", "/api/ratings/me/dupr", { id: "ab12cd", doubles: "4.25", singles: "" }, login.cookie);
    expect(ok.json.ok, ok.json.error).toBe(true);
    const me = ok.json as RatingsMe;
    expect(me.dupr).toEqual({ id: "AB12CD", doubles: 4.25, singles: null });
    const first = me.history.filter((h) => h.kind === "doubles").at(-1)!;
    expect(first.before).toBe(4.25);
  });

  it("gives every player in a tournament a rating, by account or as a guest", async () => {
    const r = await req("GET", "/api/tournaments/winter-smash/ratings");
    expect(r.json.ok).toBe(true);
    const players = r.json.players as Record<string, { doubles: { placement: unknown } | null; singles: { placement: unknown } | null; linked: boolean }>;
    expect(players.m9).toMatchObject({ linked: true }); // Isaac
    expect(Object.values(players).some((p) => !p.linked)).toBe(true); // guests are rated too
    // Names link to the account behind them; a private one says so
    const isaacId = (db.prepare("SELECT id FROM users WHERE email = ?").get(isaac.email) as { id: string }).id;
    expect(r.json.accounts.m9).toEqual({ userId: isaacId, isPublic: true });
    db.prepare("UPDATE users SET profile_public = 0 WHERE id = ?").run(isaacId);
    const seen = (await req("GET", "/api/tournaments/winter-smash/ratings")).json;
    expect(seen.accounts.m9.isPublic).toBe(false);
    // Private: the current rating still shows, but nothing about how it's moving or how much they play
    expect(r.json.players.m9.doubles.matches).toBeGreaterThan(0);
    expect(seen.players.m9.doubles).toMatchObject({ rating: r.json.players.m9.doubles.rating, matches: 0, lastPlayedAt: null, trend: "normal" });
    const own = await req("POST", "/api/auth/login", { email: isaac.email, password: isaac.password });
    expect((await req("GET", "/api/tournaments/winter-smash/ratings", undefined, own.cookie)).json.players.m9.doubles.matches).toBe(r.json.players.m9.doubles.matches);
    db.prepare("UPDATE users SET profile_public = 1 WHERE id = ?").run(isaacId);
    expect(Object.keys(players).length).toBeGreaterThan(5);
    // Players still in placement show as not rated
    for (const p of Object.values(players)) for (const k of [p.doubles, p.singles]) if (k) expect(k.placement).toBeNull();
    const placing = db.prepare("SELECT COUNT(*) AS n FROM ors_ratings WHERE player_key LIKE 'g:winter-smash:%' AND matches < 5").get() as { n: number };
    expect(placing.n).toBeGreaterThan(0);
    expect((await req("GET", "/api/tournaments/nope/ratings")).status).toBe(404);
  });

  it("gives the ORS page your full history of one kind, oldest first", async () => {
    expect((await req("GET", "/api/ratings/me/history?kind=doubles")).status).toBe(401);
    const login = await req("POST", "/api/auth/login", { email: isaac.email, password: isaac.password });
    const page = (await req("GET", "/api/ratings/me/history?kind=doubles", undefined, login.cookie)).json as OrsHistoryPage & { ok: boolean };
    expect(page.ok).toBe(true);
    expect(page.kind).toBe("doubles");
    expect(page.matches.length).toBe(page.current?.matches);
    expect(page.matches.every((m) => m.kind === "doubles")).toBe(true);
    for (let i = 1; i < page.matches.length; i++) {
      expect(page.matches[i].at).toBeGreaterThanOrEqual(page.matches[i - 1].at);
      expect(page.matches[i].before).toBeCloseTo(page.matches[i - 1].after, 3);
    }
    expect(page.matches.at(-1)!.after).toBeCloseTo(page.current!.rating, 3);
    // Everyone in a match is named one by one, adding up to the same names, and each has somewhere to link
    for (const m of page.matches) {
      expect(m.people!.partner?.name ?? null).toBe(m.partner);
      expect(m.people!.opponents.map((p) => p.name).join(" & ")).toBe(m.opponents);
      for (const p of [m.people!.partner!, ...m.people!.opponents]) {
        if (p.userId) expect((db.prepare("SELECT COUNT(*) AS n FROM users WHERE id = ?").get(p.userId) as { n: number }).n).toBe(1);
        else {
          const row = db.prepare("SELECT partner FROM ors_history WHERE player_key = ? AND match_id = ?").get(`g:${p.tournamentId}:${p.playerId}`, m.matchId) as { partner: string };
          expect(row.partner).not.toBe(p.name);
        }
      }
    }
    // Anything but "singles" means doubles; singles has nothing yet for Isaac
    const singles = (await req("GET", "/api/ratings/me/history?kind=singles", undefined, login.cookie)).json as OrsHistoryPage;
    expect(singles.matches.every((m) => m.kind === "singles")).toBe(true);
  });

  it("lets the Tournament Director turn ORS off for a tournament, and back on", async () => {
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM ors_history WHERE tournament_id = 'winter-smash'").get() as { n: number }).n;
    recomputeRatings(db);
    const before = count();
    expect(before).toBeGreaterThan(0);
    const director = await req("POST", "/api/auth/login", { email: "director@courtside.test", password: DEMO_ACCOUNTS.find((a) => a.email.startsWith("director"))!.password });
    const off = await req("POST", "/api/tournaments/winter-smash/actions", { type: "updateSettings", settings: { countsForOrs: false } }, director.cookie);
    expect(off.json.ok, off.json.error).toBe(true);
    recomputeRatings(db);
    expect(count()).toBe(0);
    // Co-directors run the day but can't change it; neither can players
    const cohost = DEMO_STAFF.find((a) => a.email.startsWith("cohost"))!;
    const co = await req("POST", "/api/auth/login", { email: cohost.email, password: cohost.password });
    const coTry = await req("POST", "/api/tournaments/winter-smash/actions", { type: "updateSettings", settings: { countsForOrs: true } }, co.cookie);
    expect(coTry.status).toBe(403);
    expect(coTry.json.error).toMatch(/Only the Tournament Director/);
    const player = await req("POST", "/api/auth/login", { email: isaac.email, password: isaac.password });
    expect((await req("POST", "/api/tournaments/winter-smash/actions", { type: "updateSettings", settings: { countsForOrs: true } }, player.cookie)).status).toBe(403);
    expect((await req("POST", "/api/tournaments/winter-smash/actions", { type: "updateSettings", settings: { countsForOrs: true } }, director.cookie)).json.ok).toBe(true);
    recomputeRatings(db);
    expect(count()).toBe(before);
  });

  it("needs sign-in for your own rating", async () => {
    expect((await req("GET", "/api/ratings/me")).status).toBe(401);
    expect((await req("PUT", "/api/ratings/me/dupr", { doubles: 4 })).status).toBe(401);
  });

  it("linking a guest to an account carries their results over", () => {
    const omar = findUserByEmail(db, "omar@courtside.test")!;
    const before = db.prepare("SELECT COUNT(*) AS n FROM ors_history WHERE player_key = ?").get(`u:${omar.id}`) as { n: number };
    linkPlayer(db, "metro-league-night", "p3", omar.id); // pretend he played there as a guest
    recomputeRatings(db);
    const after = db.prepare("SELECT COUNT(*) AS n FROM ors_history WHERE player_key = ?").get(`u:${omar.id}`) as { n: number };
    expect(after.n).toBeGreaterThan(before.n);
  });
});

describe("ratings next to names", () => {
  it("looks up a player's rating by account or guest profile, and null when unrated", async () => {
    const { ratingTags } = await import("./ratings");
    const { openDb } = await import("./db");
    const db = openDb(":memory:");
    db.prepare("INSERT INTO ors_ratings (player_key, kind, rating, deviation, matches, last_played_at) VALUES (?, ?, ?, ?, ?, ?)").run("g:t1:p1", "doubles", 3.9, 0.3, 8, Date.now());
    const tags = ratingTags(db);
    expect(tags.player("t1", "p1", "doubles")).toMatchObject({ rating: 3.9 });
    expect(tags.player("t1", "p1", "singles")).toBeNull();
    expect(tags.user("nobody", "doubles")).toBeNull();
    expect(tags.user(null, "doubles")).toBeNull();
  });

  it("after a change, writes only what changed and ends up the same as a full rebuild", async () => {
    recomputeRatings(db);
    const dump = () => ({
      ratings: db.prepare("SELECT * FROM ors_ratings ORDER BY player_key, kind").all(),
      history: db.prepare("SELECT * FROM ors_history ORDER BY player_key, kind, tournament_id, match_id").all(),
    });
    // Isaac's new DUPR is a new starting point: every one of his matches (and his opponents') moves.
    const before = dump();
    setDupr(db, findUserByEmail(db, isaac.email)!.id, { doubles: 4.6 });
    await new RatingService(db, 0).refresh();
    const after = dump();
    expect(after).not.toEqual(before);
    recomputeRatings(db);
    expect(dump()).toEqual(after);
  });
});
