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
  DEV_PLACED,
  isPlacing,
  performanceRating,
  PLACEMENT_MATCHES,
  PLACEMENT_RANGE,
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
    // Certainty comes all at once, when placement ends
    for (let i = 1; i < PLACEMENT_MATCHES; i++) rateMatch({ sideA: ["new"], sideB: ["vet"], games: [[11, 5]], at: DAY * (i + 1) }, s.get, s.set);
    expect(s.r("new").deviation).toBe(DEV_PLACED);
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

describe("ORS: placement matches", () => {
  /** Plays `n` singles matches for "new" against established 4.000s, one a day. */
  const place = (scores: [number, number][], seed: Record<string, Partial<RatingState>> = {}) => {
    const s = store({ vet: { rating: 4, deviation: 0.15 }, ...seed });
    const outs = scores.map((g, i) => rateMatch({ sideA: ["new"], sideB: ["vet"], games: [g], at: DAY * (i + 1) }, s.get, s.set));
    const mine = outs.map((o) => o.changes.find((c) => c.key === "new")!);
    return { s, mine };
  };

  it("stays unrated until all placement matches are played, then starts at their average", () => {
    const { s, mine } = place([[11, 9], [11, 7], [9, 11], [11, 4], [7, 11]]);
    expect(PLACEMENT_MATCHES).toBe(5);
    expect(mine.map((c) => c.why.placement?.match)).toEqual([1, 2, 3, 4, 5]);
    const perf = mine.map((c) => c.why.placement!.performance);
    const avg = perf.reduce((x, y) => x + y, 0) / perf.length;
    expect(s.r("new").rating).toBeCloseTo(avg, 3);
    expect(s.r("new").matches).toBe(5);
    expect(isPlacing(s.r("new"))).toBe(false);
    expect(s.r("new").placement).toBeUndefined();
    // Wins against a 4.000 place you above 4.000, losses below
    expect(perf[0]).toBeGreaterThan(4);
    expect(perf[2]).toBeLessThan(4);
    // Each match's rating is the running average so far
    expect(mine[1].after).toBeCloseTo((perf[0] + perf[1]) / 2, 3);
  });

  it("matches the same result every time: performance is the rating that predicts it", () => {
    const { s, mine } = place(Array.from({ length: 5 }, () => [11, 9] as [number, number]));
    const p = mine[0].why.placement!.performance;
    // (The opponent drops a little with each loss, so it's close, not exact.)
    for (const c of mine) expect(c.why.placement!.performance).toBeCloseTo(p, 1);
    expect(s.r("new").rating).toBeCloseTo(p, 1);
    expect(expectedShare(p, 4, 0.15)).toBeCloseTo(outcome(11, 9, true), 2);
  });

  it("one blowout can't place you more than 1.5 from the side you played", () => {
    expect(performanceRating(1, 4, 0.15)).toBeCloseTo(4 + PLACEMENT_RANGE);
    expect(performanceRating(0, 4, 0.15)).toBeCloseTo(4 - PLACEMENT_RANGE);
  });

  it("from the sixth match on, ratings move the usual way", () => {
    const five = Array.from({ length: 5 }, () => [11, 9] as [number, number]);
    const { s, mine } = place([...five, [4, 11]]);
    expect(s.r("new").matches).toBe(6);
    const after5 = place(five).s.r("new").rating;
    expect(mine[5].why.placement).toBeUndefined();
    expect(s.r("new").rating).toBeLessThan(after5 - 0.05); // a loss after placement drops you
    expect(s.r("new").deviation).toBeLessThan(DEV_PLACED);
  });

  it("in doubles, a strong partner earns less credit for the same win", () => {
    const run = (partner: number) => {
      const s = store({ p: { rating: partner }, x: { rating: 4 }, y: { rating: 4 } });
      const o = rateMatch({ sideA: ["new", "p"], sideB: ["x", "y"], games: [[11, 9]], at: DAY }, s.get, s.set);
      return o.changes.find((c) => c.key === "new")!.why.placement!.performance;
    };
    // With an established partner, nearly all of the gap is yours
    expect(run(3) - run(5)).toBeGreaterThan(1.8);
  });

  it("two new partners share the credit evenly, so one result can't swing either far", () => {
    const s = store({ x: { rating: 4 }, y: { rating: 4 } });
    const o = rateMatch({ sideA: ["new1", "new2"], sideB: ["x", "y"], games: [[11, 2]], at: DAY }, s.get, s.set);
    const [a, b] = ["new1", "new2"].map((k) => o.changes.find((c) => c.key === k)!.why.placement!.performance);
    expect(a).toBeCloseTo(b, 3);
    expect(a).toBeLessThanOrEqual(4 + PLACEMENT_RANGE + 0.001);
  });

  it("a self-reported DUPR is the stand-in while placing, not part of the average", () => {
    const seeded = { new: { ...newRating(5.5) } };
    const { s, mine } = place(Array.from({ length: 5 }, () => [11, 9] as [number, number]), seeded);
    expect(mine[0].before).toBe(5.5);
    expect(s.r("new").rating).toBeCloseTo(mine[0].why.placement!.performance, 1);
    expect(s.r("new").rating).toBeLessThan(5);
  });

  it("each placement match is read on its own, so an early blowout doesn't color the rest", () => {
    const blowoutFirst = place([[11, 0], [11, 9], [11, 9], [11, 9], [11, 9]]).mine.map((c) => c.why.placement!.performance);
    const plain = place(Array.from({ length: 5 }, () => [11, 9] as [number, number])).mine.map((c) => c.why.placement!.performance);
    expect(blowoutFirst[1]).toBeCloseTo(plain[1], 1);
  });
});
