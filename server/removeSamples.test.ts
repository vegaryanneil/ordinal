import { describe, expect, it } from "vitest";
import { emptyTournament } from "../src/engine/tournament";
import { buildSamples } from "../src/samples";
import { DEMO_TOURNAMENT_ID } from "../src/shared/api";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { register } from "./registration";
import { removeSamples, seedDemo, seedDemoClub, seedDemoStaff, seedRegistration, seedSamples } from "./seed";
import { createTournament, loadTournament } from "./tournaments";

async function seeded(): Promise<DB> {
  const db = openDb(":memory:");
  await seedDemo(db);
  await seedRegistration(db);
  await seedDemoStaff(db);
  await seedSamples(db);
  seedDemoClub(db);
  return db;
}
const count = (db: DB, sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const SAMPLE_IDS = buildSamples().map((s) => s.state.id);

describe("taking sample tournaments off a public server", () => {
  it("removes every sample and the demo club, keeps the demo and real tournaments, and leaves nothing behind", async () => {
    const db = await seeded();
    createTournament(db, emptyTournament({ id: "real-open", name: "Real Open", venue: "", dates: "", courts: 4 }));
    expect(SAMPLE_IDS.every((id) => loadTournament(db, id))).toBe(true);

    const { removed, kept } = await removeSamples(db);
    expect(kept).toEqual([]);
    expect(removed).toContain("Harbor City Championships");
    expect(removed).toContain("Lakeside Pickleball Club (demo club)");
    expect(SAMPLE_IDS.some((id) => loadTournament(db, id))).toBe(false);
    expect(loadTournament(db, DEMO_TOURNAMENT_ID)).toBeTruthy();
    expect(loadTournament(db, "real-open")).toBeTruthy();
    expect(count(db, "SELECT COUNT(*) AS n FROM clubs")).toBe(0);
    // No orphaned rows anywhere.
    const ids = SAMPLE_IDS.map(() => "?").join(",");
    for (const table of ["orders", "divisions", "player_links", "tournament_directors", "audit_log", "ors_history"])
      expect(count(db, `SELECT COUNT(*) AS n FROM ${table} WHERE tournament_id IN (${ids})`, ...SAMPLE_IDS)).toBe(0);
    expect(count(db, "SELECT COUNT(*) AS n FROM entries WHERE division_id NOT IN (SELECT id FROM divisions)")).toBe(0);
    expect(count(db, "SELECT COUNT(*) AS n FROM order_items WHERE order_id NOT IN (SELECT id FROM orders)")).toBe(0);

    // Running it again (every restart) is harmless.
    expect(await removeSamples(db)).toEqual({ removed: [], kept: [] });
  });

  it("keeps a sample that real accounts signed up for, unless told to remove it anyway", async () => {
    const db = await seeded();
    const tony = await createUser(db, "tony@example.test", "Tony Tester", "tony-test-pass");
    db.prepare("UPDATE users SET phone = '+15550001111', email_verified_at = 1 WHERE id = ?").run(tony.id);
    const div = (db.prepare("SELECT id FROM divisions WHERE tournament_id = 'harbor-city-championships' AND team_size = 1 LIMIT 1").get() ??
      db.prepare("SELECT id FROM divisions WHERE tournament_id = 'harbor-city-championships' LIMIT 1").get()) as { id: string };
    register(db, "harbor-city-championships", tony, { divisionId: div.id, lookingForPartner: true });

    const first = await removeSamples(db);
    expect(first.kept).toEqual([{ name: "Harbor City Championships", realUsers: 1 }]);
    expect(loadTournament(db, "harbor-city-championships")).toBeTruthy();
    expect(loadTournament(db, "lakeside-spring-open")).toBeFalsy();

    const second = await removeSamples(db, { evenWithRealUsers: true });
    expect(second.removed).toEqual(["Harbor City Championships"]);
    expect(loadTournament(db, "harbor-city-championships")).toBeFalsy();
    // The account itself is untouched.
    expect(count(db, "SELECT COUNT(*) AS n FROM users WHERE id = ?", tony.id)).toBe(1);
  });
});
