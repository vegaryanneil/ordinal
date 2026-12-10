import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RatingsMe } from "../src/shared/api";
import { createApp } from "./app";
import { findUserByEmail } from "./auth";
import { openDb, type DB } from "./db";
import { recomputeRatings, RatingService, setDupr } from "./ratings";
import { DEMO_ACCOUNTS, seedDemo, seedDemoStaff, seedRegistration, seedSamples } from "./seed";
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
    const players = r.json.players as Record<string, { doubles: unknown; singles: unknown; linked: boolean }>;
    expect(players.m9).toMatchObject({ linked: true }); // Isaac
    expect(players.m1).toMatchObject({ linked: false });
    expect(Object.keys(players).length).toBeGreaterThan(10);
    expect((await req("GET", "/api/tournaments/nope/ratings")).status).toBe(404);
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
