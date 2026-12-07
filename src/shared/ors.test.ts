import { describe, expect, it } from "vitest";
import { DEFAULT_RATING, DEV_MAX, DEV_MIN, expectedShare, kFactor, newRating, rateMatch, reliability, type RatingState } from "./ors";

const DAY = 86_400_000;

/** A little rating store for tests. */
function store(seed: Record<string, Partial<RatingState>> = {}) {
  const m = new Map<string, RatingState>();
  for (const [k, v] of Object.entries(seed)) m.set(k, { rating: DEFAULT_RATING, deviation: 0.2, matches: 20, lastPlayedAt: 0, ...v });
  return {
    get: (k: string) => m.get(k) ?? newRating(),
    set: (k: string, r: RatingState) => void m.set(k, r),
    r: (k: string) => m.get(k)!,
  };
}

describe("ORS rating math", () => {
  it("expects the stronger side to win more points", () => {
    expect(expectedShare(4, 4)).toBeCloseTo(0.5);
    expect(expectedShare(4.5, 4)).toBeGreaterThan(0.7);
    expect(expectedShare(3.7, 4.0)).toBeLessThan(9 / 20); // so losing 9–11 is an over-performance
  });

  it("a close loss to a stronger player can raise your rating", () => {
    const s = store({ a: { rating: 3.7 }, b: { rating: 4.0 } });
    const out = rateMatch({ sideA: ["a"], sideB: ["b"], games: [[9, 11]], at: DAY }, s.get, s.set);
    expect(out.counted).toBe(true);
    expect(s.r("a").rating).toBeGreaterThan(3.7);
    expect(s.r("b").rating).toBeLessThan(4.0);
  });

  it("a narrow win over a weaker player can lower your rating", () => {
    const s = store({ a: { rating: 4.3 }, b: { rating: 4.0 } });
    rateMatch({ sideA: ["a"], sideB: ["b"], games: [[11, 9]], at: DAY }, s.get, s.set);
    expect(s.r("a").rating).toBeLessThan(4.3);
  });

  it("gap rule: a favorite 0.5+ higher who wins changes nobody, but an upset counts", () => {
    const s = store({ a: { rating: 4.5 }, b: { rating: 4.0 } });
    const fav = rateMatch({ sideA: ["a"], sideB: ["b"], games: [[11, 9]], at: DAY }, s.get, s.set);
    expect(fav).toMatchObject({ counted: false, reason: "gap" });
    expect(s.r("a").rating).toBe(4.5);
    expect(s.r("b").rating).toBe(4.0);
    expect(s.r("a").matches).toBe(20);

    const upset = rateMatch({ sideA: ["a"], sideB: ["b"], games: [[9, 11]], at: 2 * DAY }, s.get, s.set);
    expect(upset.counted).toBe(true);
    expect(s.r("b").rating).toBeGreaterThan(4.0);
    expect(s.r("a").rating).toBeLessThan(4.5);
  });

  it("doubles uses each side's average, and each partner moves by their own certainty", () => {
    const s = store({ a1: { rating: 4.0, deviation: 0.1 }, a2: { rating: 3.0, deviation: 0.9 }, b1: { rating: 3.5 }, b2: { rating: 3.5 } });
    const out = rateMatch({ sideA: ["a1", "a2"], sideB: ["b1", "b2"], games: [[11, 3]], at: DAY }, s.get, s.set);
    expect(out.sideRating).toEqual([3.5, 3.5]);
    const gain = (k: string) => out.changes.find((c) => c.key === k)!.change;
    expect(gain("a1")).toBeGreaterThan(0);
    expect(gain("a2")).toBeGreaterThan(gain("a1") * 3); // the unsure partner moves much more
    expect(gain("b1")).toBeLessThan(0);
  });

  it("new players move a lot, settled players a little, and certainty grows with matches", () => {
    expect(kFactor(DEV_MAX)).toBeGreaterThan(kFactor(DEV_MIN) * 5);
    const s = store({ vet: { rating: 3.5, deviation: DEV_MIN } });
    rateMatch({ sideA: ["new"], sideB: ["vet"], games: [[11, 5]], at: DAY }, s.get, s.set);
    const newGain = s.r("new").rating - 3.5;
    const vetLoss = 3.5 - s.r("vet").rating;
    expect(newGain).toBeGreaterThan(vetLoss * 5);
    expect(s.r("new").deviation).toBeLessThan(DEV_MAX);
    expect(reliability(s.r("new").deviation)).toBeGreaterThan(reliability(DEV_MAX));
  });

  it("time off makes a rating less certain again", () => {
    const s = store({ a: { rating: 4, deviation: DEV_MIN, lastPlayedAt: 0 }, b: { rating: 4, deviation: DEV_MIN, lastPlayedAt: 0 } });
    const soon = rateMatch({ sideA: ["a"], sideB: ["b"], games: [[11, 6]], at: DAY }, s.get, s.set);
    const t = store({ a: { rating: 4, deviation: DEV_MIN, lastPlayedAt: 0 }, b: { rating: 4, deviation: DEV_MIN, lastPlayedAt: 0 } });
    const later = rateMatch({ sideA: ["a"], sideB: ["b"], games: [[11, 6]], at: 180 * DAY }, t.get, t.set);
    expect(later.changes[0].change).toBeGreaterThan(soon.changes[0].change * 2);
    expect(reliability(later.changes[0].deviationBefore)).toBeGreaterThan(50);
    expect(reliability(later.changes[0].deviationBefore)).toBeLessThan(80);
  });

  it("starts from a self-reported DUPR when there is one", () => {
    expect(newRating(4.213)).toMatchObject({ rating: 4.213, deviation: 0.5 });
    expect(newRating(9)).toMatchObject({ rating: 8 });
    expect(newRating(null)).toMatchObject({ rating: DEFAULT_RATING, deviation: DEV_MAX });
  });

  it("stays within 2.000–8.000", () => {
    const s = store({ a: { rating: 7.99, deviation: DEV_MAX }, b: { rating: 7.99, deviation: DEV_MAX } });
    rateMatch({ sideA: ["a"], sideB: ["b"], games: [[11, 0]], at: DAY }, s.get, s.set);
    expect(s.r("a").rating).toBe(8);
  });
});
