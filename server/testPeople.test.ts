import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { addPlayers, emptyTournament } from "../src/engine/tournament";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { findPlayers, topPlayers } from "./findPlayers";
import { demoTournaments } from "./testPeople";
import { createTournament, linkPlayer, listTournaments } from "./tournaments";

const PW = "test-password-1";
let db: DB;
let me = "";

beforeAll(async () => {
  db = openDb(":memory:");
  const real = await createUser(db, "robin@example.test", "Robin Vale", PW);
  const fake = await createUser(db, "robin.fake@courtside.test", "Robin Fake", PW);
  me = real.id;
  for (const [id, u] of [["real-cup", real], ["made-up-cup", fake]] as const) {
    createTournament(db, addPlayers(emptyTournament({ id, name: id, venue: "", dates: "", courts: 1 }), [{ id: "p1", name: u.name }]));
    linkPlayer(db, id, "p1", u.id);
    db.prepare("INSERT INTO ors_ratings (player_key, kind, rating, deviation, volatility, matches, last_played_at) VALUES (?, 'doubles', 5, 0.2, 0.06, 20, ?)").run(`u:${u.id}`, Date.now());
  }
});
afterEach(() => vi.unstubAllEnvs());

describe("made-up people on the live site", () => {
  const found = () => findPlayers(db, me, { name: "Robin" }).players.map((p) => p.name).sort();
  const top = () => topPlayers(db, me, {}).players.map((p) => p.name).sort();
  const demos = () => listTournaments(db, me).filter((t) => t.isDemo).map((t) => t.id);

  it("are left out of search and rankings, and their events say demo", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(found()).toEqual(["Robin Vale"]);
    expect(top()).toEqual(["Robin Vale"]);
    expect(demos()).toEqual(["made-up-cup"]);
    expect(demoTournaments(db).has("real-cup")).toBe(false);
  });

  it("show as normal on a local server", () => {
    expect(found()).toEqual(["Robin Fake", "Robin Vale"]);
    expect(top()).toEqual(["Robin Fake", "Robin Vale"]);
    expect(demos()).toEqual([]);
  });
});
