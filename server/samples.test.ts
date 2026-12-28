import { describe, expect, it } from "vitest";
import { sectionTournaments } from "../src/shared/sections";
import { findUserByEmail } from "./auth";
import { openDb } from "./db";
import { BORDER_PLAYERS, BORDER_SHOWCASE_ID } from "../src/samples";
import { TIERS, bestRating, tierFor } from "../src/shared/tiers";
import { idleDrop } from "../src/shared/ors";
import { REGIONS } from "../src/shared/findPlayers";
import { US_STATES } from "../src/shared/address";
import { findPlayers, topPlayers } from "./findPlayers";
import { recomputeRatings, ratingTags } from "./ratings";
import { seedBorders, seedDemo, seedDemoStaff, seedRegistration, seedSamples } from "./seed";
import { listTournaments, loadTournament, tournamentSignups } from "./tournaments";

// The sample tournaments must cover every section of the tournament list.

describe("sample tournaments", () => {
  it("fill every section of the list, and land differently for each demo player", async () => {
    const db = openDb(":memory:");
    await seedDemo(db);
    await seedRegistration(db);
    await seedDemoStaff(db);
    const added = await seedSamples(db);
    expect(added).toHaveLength(8);
    expect(await seedSamples(db)).toHaveLength(0); // only once

    const view = (email: string | null) => {
      const id = email ? findUserByEmail(db, email)!.id : undefined;
      return Object.fromEntries(sectionTournaments(listTournaments(db, id)).map((s) => [s.key, s.items.map((i) => `${i.t.id}:${i.timing}`)]));
    };

    expect(view("isaac@courtside.test")).toEqual({
      active: ["winter-smash:in_progress"],
      playing: ["metro-league-night:in_progress"],
      completed: ["turkey-trot-doubles:completed", "fall-classic:completed"],
      upcoming: ["harbor-city-championships:upcoming", "lakeside-spring-open:upcoming", "founders-invitational:unscheduled"],
      past: ["autumn-invitational:completed", "summer-slam:completed"],
    });
    expect(view("omar@courtside.test").completed).toEqual(["autumn-invitational:completed", "summer-slam:completed"]);
    expect(view("omar@courtside.test").past).toEqual(["turkey-trot-doubles:completed", "fall-classic:completed"]);
    // The demo director runs every sample but played in none: all finished ones are Past for them.
    const director = view("director@courtside.test");
    expect(director.completed).toBeUndefined();
    expect(director.past).toEqual(["turkey-trot-doubles:completed", "autumn-invitational:completed", "fall-classic:completed", "summer-slam:completed"]);
    // Owners aren't part of every tournament: what's on today is under Playing right now
    expect(view("owner@courtside.test").playing).toEqual(["winter-smash:in_progress", "metro-league-night:in_progress"]);
    expect(view(null)).toEqual({
      playing: ["winter-smash:in_progress", "metro-league-night:in_progress"],
      upcoming: ["harbor-city-championships:upcoming", "lakeside-spring-open:upcoming", "founders-invitational:unscheduled"],
      past: ["turkey-trot-doubles:completed", "autumn-invitational:completed", "fall-classic:completed", "summer-slam:completed"],
    });

    // Finished tournaments were played out; the one running today is part-way.
    for (const id of ["fall-classic", "summer-slam", "turkey-trot-doubles", "autumn-invitational"]) {
      const s = loadTournament(db, id)!.state;
      expect(Object.keys(s.assignments)).toHaveLength(0);
      expect(Object.keys(s.results).length).toBeGreaterThan(5);
    }
    const live = loadTournament(db, "metro-league-night")!.state;
    expect(Object.keys(live.assignments).length).toBeGreaterThan(0);

    // Harbor City has sign-ups, with Isaac & Omar as one team
    const harbor = listTournaments(db, undefined).find((t) => t.id === "harbor-city-championships")!;
    expect(harbor.registrationOpen).toBe(true);
    const names = tournamentSignups(db, harbor.id).flatMap((b) => (b.teams ?? []).map((t) => t.names.join(" & ")));
    expect(names).toContain("Isaac Ito & Omar Okafor");
  });
});

describe("border showcase", () => {
  it("has three rated players at every border, from the 2s to past 6", async () => {
    const db = openDb(":memory:");
    expect(await seedBorders(db)).toBe(true);
    expect(await seedBorders(db)).toBe(false); // only once
    expect(Object.keys(loadTournament(db, BORDER_SHOWCASE_ID)!.state.results)).toHaveLength(72);
    recomputeRatings(db);
    const tags = ratingTags(db);
    const ratings = BORDER_PLAYERS.map((p) => {
      const id = findUserByEmail(db, p.email)!.id;
      const best = bestRating({ singles: tags.user(id, "singles"), doubles: null });
      expect(tierFor(best)?.level, `${p.name} ${best}`).toBe(p.level);
      return best!;
    });
    expect(Math.min(...ratings)).toBeLessThan(3);
    expect(Math.max(...ratings)).toBeGreaterThan(6);
    for (const t of TIERS) expect(findPlayers(db, "", { name: t.name }).players).toHaveLength(3);

    // Top 25: highest first, by country, region and state.
    const top = (where?: unknown, kind: unknown = "singles") => topPlayers(db, "", { kind, where }).players;
    expect(top().map((p) => p.rating.rating)).toEqual([...ratings].sort((a, b) => b - a));
    expect(top()[0]).toMatchObject({ rank: 1, name: "Yuri Zenith" });
    expect(top("west").map((p) => p.place)).toEqual(Array(6).fill("Boulder, CO"));
    expect(top("CO")).toEqual(top("west"));
    expect(top("northeast").map((p) => p.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(top("NY")).toEqual([]);
    expect(top("", "doubles")).toEqual([]);
    for (const bad of ["ZZ", "co", "constructor"]) expect(() => top(bad)).toThrow(/region or a state/);

    // Private, deleted and still-placing players never show; an under-18's state doesn't count.
    const yuri = findUserByEmail(db, "yuri.zenith@courtside.test")!.id;
    const set = (sql: string, ...v: (string | number | null)[]) => db.prepare(`UPDATE users SET ${sql} WHERE id = ?`).run(...v, yuri);
    const has = (where?: string) => top(where).some((p) => p.id === yuri);
    const home = top().find((p) => p.id === yuri)!.place!.slice(-2);
    expect([has(), has(home)]).toEqual([true, true]);
    set("birth_date = ?", `${new Date().getUTCFullYear() - 14}-01-01`);
    expect([has(), has(home), top().find((p) => p.id === yuri)!.place]).toEqual([true, false, null]);
    set("birth_date = NULL, profile_public = 0");
    expect(has()).toBe(false);
    set("profile_public = 1");
    db.prepare("UPDATE ors_ratings SET matches = 4 WHERE player_key = ?").run(`u:${yuri}`);
    expect(has()).toBe(false);

    // A year without a match lowers a rating everywhere it's shown, and the ranking follows.
    db.prepare("UPDATE ors_ratings SET matches = 6 WHERE player_key = ?").run(`u:${yuri}`);
    expect(top()[0].id).toBe(yuri);
    const best = top()[0].rating.rating;
    const later = topPlayers(db, "", { kind: "singles", where: "" }, Date.now() + 500 * 86_400_000).players;
    expect(later[0].rating.rating).toBeCloseTo(best - idleDrop(507), 3);
    db.prepare("UPDATE ors_ratings SET last_played_at = last_played_at - ? WHERE player_key = ?").run(1500 * 86_400_000, `u:${yuri}`);
    expect(top()[0].id).not.toBe(yuri);
    expect(top().map((p) => p.rating.rating)).toEqual(top().map((p) => p.rating.rating).sort((a, b) => b - a));

    // Same rating, same rank; and never more than 25.
    db.prepare("UPDATE ors_ratings SET rating = 5, matches = 6, last_played_at = ? WHERE kind = 'singles'").run(Date.now());
    expect(new Set(top().map((p) => p.rank))).toEqual(new Set([1]));
    const add = db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, 'x', 1)");
    const rate = db.prepare("INSERT INTO ors_ratings (player_key, kind, rating, deviation, volatility, matches, last_played_at) VALUES (?, 'singles', 4, 0.2, 0.06, 9, NULL)");
    for (let i = 0; i < 5; i++) (add.run(`x${i}`, `x${i}@example.test`, `Extra ${i}`), rate.run(`u:x${i}`));
    expect(top()).toHaveLength(25);
    expect(top()[24].rank).toBe(25);
  });

  it("knows every state's region", () => {
    const all = Object.values(REGIONS).flatMap((r) => r.states);
    expect(new Set(all).size).toBe(all.length);
    expect(US_STATES.map(([c]) => c as string).filter((c) => !all.includes(c))).toEqual(["PR"]);
  });
});
