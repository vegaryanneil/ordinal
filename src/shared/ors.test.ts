import { describe, expect, it } from "vitest";
import {
  competitivenessWeight,
  DEFAULT_RATING,
  DEV_MAX,
  DEV_MIN,
  expectation,
  expectedShare,
  formatWeight,
  newRating,
  outcome,
  rateMatch,
  reliability,
  VOL_START,
  closePeriod,
  type RatingState,
} from "./ors";

const DAY = 86_400_000;

/** A little rating store for tests. Seeded players are established (±0.2, 20 matches). */
function store(seed: Record<string, Partial<RatingState>> = {}) {
  const m = new Map<string, RatingState>();
  for (const [k, v] of Object.entries(seed)) m.set(k, { rating: DEFAULT_RATING, deviation: 0.2, volatility: VOL_START, matches: 20, lastPlayedAt: 0, ...v });
  return {
    get: (k: string) => m.get(k) ?? newRating(),
    set: (k: string, r: RatingState) => void m.set(k, r),
    r: (k: string) => m.get(k)!,
  };
}
const one = (seed: Record<string, Partial<RatingState>>, a: string[], b: string[], games: [number, number][], at = DAY) => {
  const s = store(seed);
  const out = rateMatch({ sideA: a, sideB: b, games, at }, s.get, s.set);
  return { s, out, gain: (k: string) => out.changes.find((c) => c.key === k)!.change, why: (k: string) => out.changes.find((c) => c.key === k)!.why };
};

describe("ORS: UTR-style outcome and match weight", () => {
  it("the outcome is mostly share of points, partly the win", () => {
    expect(outcome(11, 9, true)).toBeCloseTo(0.8 * 0.55 + 0.2);
    expect(outcome(9, 11, false)).toBeCloseTo(0.8 * 0.45);
    expect(outcome(11, 0, true)).toBe(1);
  });

  it("expects the stronger side to win more points, and to win more often still", () => {
    expect(expectedShare(4, 4)).toBeCloseTo(0.5);
    const e = expectation(4.5, 4);
    expect(e.points).toBeGreaterThan(0.6);
    expect(e.points).toBeLessThan(0.7);
    expect(e.win).toBeGreaterThan(e.points);
  });

  it("longer matches and closer matchups weigh more", () => {
    expect(formatWeight(18)).toBeLessThan(formatWeight(35));
    expect(formatWeight(60)).toBe(1);
    expect(competitivenessWeight(0, false)).toBe(1);
    expect(competitivenessWeight(0.75, false)).toBeCloseTo(0.5);
    expect(competitivenessWeight(1.5, false)).toBeLessThan(0.1);
    expect(competitivenessWeight(1.5, true)).toBe(1); // surprises always count
  });

  it("a best-of-3 moves ratings more than a single game with the same point share", () => {
    const short = one({ a: {}, b: {} }, ["a"], ["b"], [[11, 7]]);
    const long = one({ a: {}, b: {} }, ["a"], ["b"], [[11, 7], [11, 7]]);
    expect(long.gain("a")).toBeGreaterThan(short.gain("a"));
    expect(short.why("a").formatWeight).toBeLessThan(1);
  });

  it("a close loss to a much stronger player raises your rating; a narrow win over a much weaker one lowers it", () => {
    const loss = one({ a: { rating: 3.4 }, b: { rating: 4.0 } }, ["a"], ["b"], [[9, 11]]);
    expect(loss.gain("a")).toBeGreaterThan(0);
    expect(loss.gain("b")).toBeLessThan(0);
    const win = one({ a: { rating: 4.6 }, b: { rating: 4.0 } }, ["a"], ["b"], [[11, 9]]);
    expect(win.gain("a")).toBeLessThan(0);
  });

  it("a lopsided expected win barely moves anyone, but the upset moves a lot", () => {
    const fav = one({ a: { rating: 5 }, b: { rating: 3.8 } }, ["a"], ["b"], [[11, 1], [11, 2]]);
    expect(Math.abs(fav.gain("a"))).toBeLessThan(0.005);
    expect(fav.why("a").competitivenessWeight).toBeLessThan(0.2);
    const upset = one({ a: { rating: 5 }, b: { rating: 3.8 } }, ["a"], ["b"], [[8, 11], [9, 11]]);
    expect(upset.gain("b")).toBeGreaterThan(0.05);
    expect(upset.why("b").competitivenessWeight).toBe(1);
  });
});

describe("ORS: Glicko-2 uncertainty and volatility", () => {
  it("new players move a lot, settled players a little, and certainty grows with matches", () => {
    const { s, gain } = one({ vet: { deviation: DEV_MIN } }, ["new"], ["vet"], [[11, 5]]);
    expect(gain("new")).toBeGreaterThan(-gain("vet") * 10);
    expect(s.r("new").deviation).toBeLessThan(DEV_MAX);
    expect(reliability(s.r("new").deviation)).toBeGreaterThan(reliability(DEV_MAX));
  });

  it("an opponent with an uncertain rating counts for less", () => {
    const sure = one({ a: {}, b: { deviation: 0.1 } }, ["a"], ["b"], [[11, 5], [11, 6]]);
    const unsure = one({ a: {}, b: { deviation: 0.9 } }, ["a"], ["b"], [[11, 5], [11, 6]]);
    expect(unsure.gain("a")).toBeLessThan(sure.gain("a"));
  });

  it("time off makes a rating less certain again, so the next match counts more", () => {
    const seed = { a: { rating: 4, deviation: 0.1 }, b: { rating: 4, deviation: 0.1 } };
    const soon = one(seed, ["a"], ["b"], [[11, 6]], DAY);
    const later = one(seed, ["a"], ["b"], [[11, 6]], 180 * DAY);
    expect(later.gain("a")).toBeGreaterThan(soon.gain("a") * 2);
    const rel = reliability(later.why("a").deviationBefore);
    expect(rel).toBeGreaterThan(50);
    expect(rel).toBeLessThan(80);
  });

  it("days of surprising results raise volatility; results in line with expectations lower it", () => {
    const run = (games: (day: number) => [number, number][], opp: number) => {
      const s = store({ a: { rating: 3.5, deviation: 0.15 } });
      for (let d = 0; d < 6; d++)
        for (let g = 0; g < 4; g++) {
          s.set("o", { rating: opp, deviation: 0.15, volatility: VOL_START, matches: 20, lastPlayedAt: 0 });
          rateMatch({ sideA: ["a"], sideB: ["o"], games: games(d), at: DAY * (d + 1) + g * 3_600_000 }, s.get, s.set);
        }
      return closePeriod(s.r("a")).volatility;
    };
    expect(run(() => [[11, 4], [11, 5]], 4.5)).toBeGreaterThan(VOL_START);
    expect(run((d) => (d % 2 ? [[11, 9], [9, 11], [11, 9]] : [[9, 11], [11, 9], [9, 11]]), 3.5)).toBeLessThan(VOL_START);
  });
});

describe("ORS: TrueSkill-style teams", () => {
  it("a team is its partners' average, and the less certain partner takes more of the change", () => {
    const { out, gain, why } = one(
      { a1: { rating: 4.0, deviation: 0.1 }, a2: { rating: 3.0, deviation: 0.9 }, b1: { rating: 3.5 }, b2: { rating: 3.5 } },
      ["a1", "a2"],
      ["b1", "b2"],
      [[11, 3]],
    );
    expect(out.sideRating).toEqual([3.5, 3.5]);
    expect(gain("a1")).toBeGreaterThan(0);
    expect(gain("a2")).toBeGreaterThan(gain("a1") * 10);
    expect(why("a2").teamShare).toBeGreaterThan(1);
    expect(why("a1").teamShare).toBeLessThan(1);
    expect(gain("b1")).toBeLessThan(0);
    expect(gain("b1")).toBeCloseTo(gain("b2")); // equally certain partners split evenly
  });

  it("the team's average moves by the team's change", () => {
    const { gain } = one({ a1: { deviation: 0.15 }, a2: { deviation: 0.45 }, b1: {}, b2: {} }, ["a1", "a2"], ["b1", "b2"], [[11, 6], [11, 7]]);
    const teamMove = (gain("a1") + gain("a2")) / 2;
    expect(teamMove).toBeGreaterThan(0);
    expect(Math.abs(gain("a1") / teamMove - 1)).toBeGreaterThan(0.3);
  });
});

describe("ORS: basics", () => {
  it("explains every change", () => {
    const { why } = one({ a: {}, b: {} }, ["a"], ["b"], [[11, 7]]);
    expect(why("a")).toMatchObject({ mySide: 3.5, theirSide: 3.5, expected: 0.5, teamShare: 1 });
    expect(why("a").actual).toBeGreaterThan(0.5);
    expect(why("a").deviationAfter).toBeLessThan(why("a").deviationBefore + 0.01);
  });

  it("starts from a self-reported DUPR when there is one", () => {
    expect(newRating(4.213)).toMatchObject({ rating: 4.213, deviation: 0.5 });
    expect(newRating(9)).toMatchObject({ rating: 8 });
    expect(newRating(null)).toMatchObject({ rating: DEFAULT_RATING, deviation: DEV_MAX });
  });

  it("stays within 2.000–8.000", () => {
    const { s } = one({ a: { rating: 7.99, deviation: DEV_MAX }, b: { rating: 7.99, deviation: DEV_MAX } }, ["a"], ["b"], [[11, 0]]);
    expect(s.r("a").rating).toBe(8);
  });

  it("ignores a match with no points", () => {
    expect(one({ a: {}, b: {} }, ["a"], ["b"], [[0, 0]]).out).toMatchObject({ counted: false, reason: "no_points" });
  });
});
