import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { achievementsFor, bracketKind, isTripleCrown, medalCounts } from "../src/shared/achievements";
import { createApp } from "./app";
import { createUser, findUserByEmail, markEmailVerified } from "./auth";
import { createClub } from "./clubs";
import { openDb, type DB } from "./db";
import { announceRegistration, clubForUnsubscribe, unsubscribeFromClub, discoverEvents, followedClubs, listClubs, setFollowClub } from "./discovery";
import { OutboxMailer } from "./mail";
import { buildProfile } from "./profiles";
import { updateSettings } from "./registration";
import { seedAddresses, seedDemo, seedDemoClub, seedDemoStaff, seedRegistration, seedSamples } from "./seed";
import { loadTournament, mutateTournament } from "./tournaments";

// Player profiles, achievements, the public event finder and club follow alerts.

const facts = (n: { signups?: number; golds?: number; silvers?: number; wins?: number; crowns?: number }) => ({
  signups: Array.from({ length: n.signups ?? 0 }, (_, i) => 1000 + i),
  medals: [
    ...Array.from({ length: n.golds ?? 0 }, (_, i) => ({ place: 1 as const, at: 2000 + i })),
    ...Array.from({ length: n.silvers ?? 0 }, (_, i) => ({ place: 2 as const, at: 3000 + i })),
  ],
  wins: Array.from({ length: n.wins ?? 0 }, (_, i) => 4000 + i),
  tripleCrowns: Array.from({ length: n.crowns ?? 0 }, (_, i) => ({ at: 5000 + i, tournament: `t${i}` })),
});

describe("achievements", () => {
  it("unlocks the tournament ladder at 1, 10, 25, 50, 100 and 200 sign-ups", () => {
    const tiers = (n: number) =>
      achievementsFor(facts({ signups: n }))
        .filter((a) => a.group === "tournaments" && a.unlocked)
        .map((a) => a.progress!.target);
    expect(tiers(0)).toEqual([]);
    expect(tiers(1)).toEqual([1]);
    expect(tiers(24)).toEqual([1, 10]);
    expect(tiers(200)).toEqual([1, 10, 25, 50, 100, 200]);
    const regular = achievementsFor(facts({ signups: 12 })).find((a) => a.id === "tournaments-10")!;
    expect(regular.unlockedAt).toBe(1009); // the 10th sign-up
    const veteran = achievementsFor(facts({ signups: 12 })).find((a) => a.id === "tournaments-50")!;
    expect(veteran).toMatchObject({ unlocked: false, unlockedAt: null, progress: { current: 12, target: 50 } });
  });

  it("counts medals, golds and wins separately", () => {
    const a = achievementsFor(facts({ golds: 1, silvers: 4, wins: 10 }));
    const on = (id: string) => a.find((x) => x.id === id)!.unlocked;
    expect(on("medals-5")).toBe(true);
    expect(on("medals-10")).toBe(false);
    expect(on("golds-1")).toBe(true);
    expect(on("golds-5")).toBe(false);
    expect(on("wins-10")).toBe(true);
    expect(medalCounts(facts({ golds: 2, silvers: 1 }).medals)).toEqual({ gold: 2, silver: 1, bronze: 0, total: 3 });
  });

  it("awards the Triple Crown for gold in singles, doubles and mixed at one tournament, and counts repeats", () => {
    expect(bracketKind(1, "Men's Singles")).toBe("singles");
    expect(bracketKind(2, "Mixed Doubles 3.5")).toBe("mixed");
    expect(bracketKind(2, "Women's Doubles")).toBe("doubles");
    expect(isTripleCrown(["singles", "doubles", "mixed"])).toBe(true);
    expect(isTripleCrown(["singles", "doubles", "doubles"])).toBe(false);
    expect(achievementsFor(facts({})).find((a) => a.id === "triple-crown")).toMatchObject({ unlocked: false, times: 0 });
    expect(achievementsFor(facts({ crowns: 2 })).find((a) => a.id === "triple-crown")).toMatchObject({ unlocked: true, unlockedAt: 5000, times: 2 });
  });
});

describe("profiles and discovery on the sample data", () => {
  let db: DB;
  let isaac: string;
  beforeAll(async () => {
    db = openDb(":memory:");
    await seedDemo(db);
    await seedRegistration(db);
    await seedDemoStaff(db);
    await seedSamples(db);
    seedDemoClub(db);
    isaac = findUserByEmail(db, "isaac@courtside.test")!.id;
  });

  it("carries a player's results across tournaments", () => {
    const p = buildProfile(db, isaac, undefined);
    expect(p).toMatchObject({ name: "Isaac Ito", isMe: false, isPublic: true, clubs: [] });
    expect(p.medals).toMatchObject({ gold: 1, silver: 1, total: 2 });
    expect(p.stats.tournaments).toBe(p.tournaments.length);
    expect(p.stats.wins + p.stats.losses).toBe(p.stats.matches);
    // Fall Classic: gold in doubles and silver in mixed.
    const fall = p.tournaments.find((t) => t.id === "fall-classic")!;
    expect(fall.brackets.map((b) => [b.kind, b.place])).toEqual(
      expect.arrayContaining([
        ["doubles", 1],
        ["mixed", 2],
      ]),
    );
    const on = (id: string) => p.achievements.find((a) => a.id === id)!.unlocked;
    expect(on("tournaments-1")).toBe(true);
    expect(on("golds-1")).toBe(true);
    expect(on("triple-crown")).toBe(false);
    // Newest first.
    const starts = p.tournaments.map((t) => t.startDate ?? "");
    expect([...starts].sort().reverse()).toEqual(starts);
  });

  it("lists events with their divisions for the finder", () => {
    const events = discoverEvents(db);
    expect(events.length).toBeGreaterThan(5);
    const harbor = events.find((e) => e.id === "harbor-city-championships")!;
    expect(harbor.registrationOpen).toBe(true);
    expect(harbor.divisions.length).toBeGreaterThan(0);
    for (const d of harbor.divisions) expect(["singles", "doubles", "mixed"]).toContain(d.kind);
    expect(events.find((e) => e.id === "lakeside-spring-open")!.club?.slug).toBe("lakeside-pickleball-club");
  });

  it("gives every sample tournament an address, and fills in any that are missing one", async () => {
    const events = discoverEvents(db);
    expect(events.every((e) => e.address)).toBe(true);
    expect(events.find((e) => e.id === "harbor-city-championships")!.address).toMatchObject({ city: "San Diego", state: "CA" });
    expect(new Set(events.map((e) => e.address!.state))).toEqual(new Set(["TX", "WI", "CO", "CA", "AZ"]));
    // A server seeded before addresses existed gets them on start-up, once.
    mutateTournament(db, "fall-classic", ({ address: _gone, ...s }) => s);
    expect(loadTournament(db, "fall-classic")!.state.address).toBeUndefined();
    expect(await seedAddresses(db)).toBe(1);
    expect(loadTournament(db, "fall-classic")!.state.address).toMatchObject({ city: "Cedar Park", state: "TX" });
    expect(await seedAddresses(db)).toBe(0);
  });

  it("follows and unfollows a club", () => {
    expect(setFollowClub(db, isaac, "lakeside-pickleball-club", true)).toEqual({ following: true, followers: 1 });
    expect(setFollowClub(db, isaac, "lakeside-pickleball-club", true).followers).toBe(1); // once only
    expect(listClubs(db, isaac)[0]).toMatchObject({ slug: "lakeside-pickleball-club", following: true, followers: 1 });
    expect(buildProfile(db, isaac, isaac).clubs.map((c) => c.slug)).toEqual(["lakeside-pickleball-club"]);
    expect(buildProfile(db, isaac, undefined).clubs).toEqual([]); // private to the follower
    expect(setFollowClub(db, isaac, "lakeside-pickleball-club", false)).toEqual({ following: false, followers: 0 });
    expect(() => setFollowClub(db, isaac, "no-such-club", true)).toThrow();
  });

  it("emails verified followers once when a club's registration opens", async () => {
    const verified = await createUser(db, "fan@example.test", "Fan", "test-password-1");
    markEmailVerified(db, verified.id);
    const unverified = await createUser(db, "quiet@example.test", "Quiet", "test-password-1");
    setFollowClub(db, verified.id, "lakeside-pickleball-club", true);
    setFollowClub(db, unverified.id, "lakeside-pickleball-club", true);
    const mail = new OutboxMailer(db);
    const sent = () => (db.prepare("SELECT to_email, subject, text FROM email_outbox WHERE to_email IN (?, ?)").all("fan@example.test", "quiet@example.test") as any[]);

    updateSettings(db, "lakeside-spring-open", { open: false });
    expect(announceRegistration(db, mail, "https://x.test", "lakeside-spring-open")).toBe(0); // not open yet
    updateSettings(db, "lakeside-spring-open", { open: true });
    expect(announceRegistration(db, mail, "https://x.test", "lakeside-spring-open")).toBe(1);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent().map((m) => m.to_email)).toEqual(["fan@example.test"]);
    expect(sent()[0].text).toContain("https://x.test/t/lakeside-spring-open/register");
    // The email's own link stops them, signed out; opening it alone doesn't, and using it twice is fine.
    const token = /https:\/\/x\.test\/unsubscribe\/([\w-]+)/.exec(sent()[0].text)![1];
    expect(clubForUnsubscribe(db, token)).toBe("Lakeside Pickleball Club");
    expect(followedClubs(db, verified.id)).toHaveLength(1);
    unsubscribeFromClub(db, token);
    unsubscribeFromClub(db, token);
    expect(followedClubs(db, verified.id)).toHaveLength(0);
    expect(followedClubs(db, unverified.id)).toHaveLength(1);
    expect(clubForUnsubscribe(db, token)).toBeNull();
    // Closing and opening again doesn't send a second time.
    expect(announceRegistration(db, mail, "https://x.test", "lakeside-spring-open")).toBe(0);
    // A tournament without a club alerts no one.
    expect(announceRegistration(db, mail, "https://x.test", "harbor-city-championships")).toBe(0);
  });
});

describe("profile and follow routes", () => {
  const PW = "test-password-1";
  let server: Server;
  let base: string;
  let db: DB;
  let annId = "";
  const jar: Record<string, string> = {};
  async function req(who: string | null, method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set && who) jar[who] = set.split(";")[0];
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  }

  beforeAll(async () => {
    db = openDb(":memory:");
    annId = (await createUser(db, "ann@example.test", "Ann", PW)).id;
    await createUser(db, "bob@example.test", "Bob", PW);
    const { app } = createApp(db, { requireAccount: false, mail: new OutboxMailer(db) });
    server = createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
    await req("ann", "POST", "/api/auth/login", { email: "ann@example.test", password: PW });
    await req("bob", "POST", "/api/auth/login", { email: "bob@example.test", password: PW });
    createClub(db, annId, { name: "Harbor Paddle", color: "#0f766e" });
  });
  afterAll(() => server.close());

  it("shows public profiles to anyone and hides private ones from everyone else", async () => {
    expect((await req(null, "GET", "/api/profiles/me")).status).toBe(401);
    expect((await req("ann", "GET", "/api/profiles/me")).json.profile).toMatchObject({ id: annId, isMe: true, isPublic: true });
    expect((await req(null, "GET", `/api/profiles/${annId}`)).json.profile).toMatchObject({ name: "Ann", isMe: false });
    expect((await req("ann", "PUT", "/api/profiles/me", { public: "nope" })).status).toBe(400);
    expect((await req("ann", "PUT", "/api/profiles/me", { public: false })).status).toBe(200);
    // Private: who it is and the current rating, and not one thing more.
    const hidden = { id: annId, name: "Ann S.", hidden: true, ratings: { doubles: { rating: 4.1, provisional: false }, singles: null } };
    db.prepare("INSERT INTO ors_ratings (player_key, kind, rating, deviation, volatility, matches, last_played_at) VALUES (?, 'doubles', 4.1, 0.05, 0.09, 12, ?)").run(`u:${annId}`, Date.now());
    db.prepare("UPDATE users SET name = 'Ann Secretname' WHERE id = ?").run(annId);
    for (const who of [null, "bob"]) {
      const r = await req(who, "GET", `/api/profiles/${annId}`);
      expect(r.status).toBe(200);
      expect(r.json.profile).toEqual(hidden);
      expect(JSON.stringify(r.json)).not.toMatch(/Secretname|matches|trend|history|medal|tournament/i);
    }
    db.prepare("UPDATE users SET name = 'Ann' WHERE id = ?").run(annId);
    expect((await req("ann", "GET", `/api/profiles/${annId}`)).json.profile.isPublic).toBe(false);
    expect((await req(null, "GET", "/api/profiles/no-such-user")).status).toBe(404);
    // A deleted account has no page at all.
    db.prepare("INSERT INTO users (id, name, email, password_hash, created_at, profile_public, deleted_at) VALUES ('gone', 'Deleted account', 'gone@x.invalid', '', 1, 0, 2)").run();
    expect((await req(null, "GET", "/api/profiles/gone")).status).toBe(404);
  });

  it("follows clubs only when signed in", async () => {
    expect((await req(null, "PUT", "/api/clubs/harbor-paddle/follow", { follow: true })).status).toBe(401);
    expect((await req("bob", "PUT", "/api/clubs/harbor-paddle/follow", { follow: true })).json).toMatchObject({ following: true, followers: 1 });
    expect((await req("bob", "GET", "/api/clubs/harbor-paddle")).json.follow).toEqual({ following: true, followers: 1 });
    expect((await req(null, "GET", "/api/clubs/harbor-paddle")).json.follow).toEqual({ following: false, followers: 1 });
    const d = await req(null, "GET", "/api/discover");
    expect(d.json.clubs).toEqual([expect.objectContaining({ slug: "harbor-paddle", followers: 1, following: false })]);
    expect(Array.isArray(d.json.events)).toBe(true);
  });
});
