import { describe, expect, it } from "vitest";
import { sectionTournaments } from "../src/shared/sections";
import { todayIso } from "../src/shared/dates";
import { findUserByEmail } from "./auth";
import { openDb } from "./db";
import { seedDemo, seedDemoStaff, seedRegistration, seedSamples } from "./seed";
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

    const today = todayIso();
    const view = (email: string | null) => {
      const id = email ? findUserByEmail(db, email)!.id : undefined;
      return Object.fromEntries(sectionTournaments(listTournaments(db, id), today).map((s) => [s.key, s.items.map((i) => `${i.t.id}:${i.timing}`)]));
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
