import { describe, expect, it } from "vitest";
import { checkScore, nightDates, normalizeTime, rng, scheduleLabel, scheduleNight, standings, weekOf, type LeagueNight } from "./league";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

describe("scheduleNight", () => {
  it("puts everyone on court when the numbers fit, with new partners each round", () => {
    const rounds = scheduleNight(ids(8), 2, 3, rng(1));
    expect(rounds).toHaveLength(3);
    const seen = new Set<string>();
    for (const r of rounds) {
      expect(r.byes).toEqual([]);
      expect(r.games.map((g) => g.court)).toEqual([1, 2]);
      const onCourt = r.games.flatMap((g) => [...g.a, ...g.b]);
      expect(new Set(onCourt).size).toBe(8);
      for (const g of r.games)
        for (const team of [g.a, g.b]) {
          const key = [...team].sort().join("|");
          expect(seen.has(key)).toBe(false); // nobody partners the same person twice in 3 rounds of 8
          seen.add(key);
        }
    }
  });

  it("shares sit-outs fairly when there are extra players or too few courts", () => {
    const rounds = scheduleNight(ids(10), 2, 5, rng(7));
    const byes = new Map<string, number>();
    for (const r of rounds) {
      expect(r.byes).toHaveLength(2);
      r.byes.forEach((p) => byes.set(p, (byes.get(p) ?? 0) + 1));
    }
    // 10 sit-outs across 10 players: one each
    expect([...byes.values()]).toEqual(Array(10).fill(1));

    const crowded = scheduleNight(ids(12), 1, 3, rng(3));
    expect(crowded.every((r) => r.games.length === 1 && r.byes.length === 8)).toBe(true);
  });

  it("needs at least four players", () => {
    expect(() => scheduleNight(ids(3), 2, 3)).toThrow(/at least 4 players/);
  });
});

describe("standings", () => {
  it("counts each player's wins, points and nights", () => {
    const night = (week: number, games: [string[], string[], [number, number] | null][]): LeagueNight => ({
      week,
      date: "2027-01-05",
      status: "done",
      present: [],
      rounds: [{ games: games.map(([a, b, score], i) => ({ court: i + 1, a, b, score })), byes: [] }],
    });
    const rows = standings(
      [
        night(1, [
          [["ann", "ben"], ["cat", "dan"], [11, 7]],
          [["eve", "fay"], ["gus", "hal"], null], // not played: doesn't count
        ]),
        night(2, [[["ann", "cat"], ["ben", "dan"], [9, 11]]]),
      ],
      { ann: "Ann", ben: "Ben", cat: "Cat", dan: "Dan" },
    );
    expect(rows.map((r) => [r.name, r.wins, r.losses, r.pointsFor - r.pointsAgainst, r.nights])).toEqual([
      ["Ben", 2, 0, 6, 2],
      ["Ann", 1, 1, 2, 2],
      ["Dan", 1, 1, -2, 2],
      ["Cat", 0, 2, -6, 2],
    ]);
  });
});

describe("scores and dates", () => {
  it("accepts finished games only", () => {
    expect(checkScore([11, 9], 11)).toEqual([11, 9]);
    expect(checkScore([13, 11], 11)).toEqual([13, 11]);
    expect(checkScore(null, 11)).toBeNull();
    expect(() => checkScore([10, 10], 11)).toThrow(/tie/);
    expect(() => checkScore([9, 7], 11)).toThrow(/go to 11/);
    expect(() => checkScore(["11", 3], 11)).toThrow(/whole numbers/);
  });

  it("lists a night for each week", () => {
    expect(nightDates("2026-12-29", 3)).toEqual(["2026-12-29", "2027-01-05", "2027-01-12"]);
    // Mondays and Wednesdays from Mon Dec 28, 2026, for 2 weeks
    expect(nightDates("2026-12-28", 2, [1, 3])).toEqual(["2026-12-28", "2026-12-30", "2027-01-04", "2027-01-06"]);
    expect(weekOf("2026-12-28", "2027-01-06")).toBe(2);
    expect(normalizeTime("6:30")).toBe("06:30");
    expect(normalizeTime("12:00")).toBe("12:00");
    expect(normalizeTime("13:00")).toBeNull();
    expect(scheduleLabel([0, 1, 2, 3, 4, 5, 6], "07:00", "AM")).toBe("Every day · 07:00 AM");
    expect(scheduleLabel([6, 1], "", "")).toBe("Mondays & Saturdays");
  });
});
