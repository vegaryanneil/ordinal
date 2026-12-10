import { describe, expect, it } from "vitest";
import { cleanPrize, describeSplits, parseSplits, payoutsFor, poolFrom, winnings } from "./prize";

describe("prize money", () => {
  it("validates the director's settings", () => {
    expect(cleanPrize({ poolPercent: 80, splits: [60, 40] })).toEqual({ poolPercent: 80, splits: [60, 40] });
    expect(cleanPrize(null)).toBeNull();
    expect(() => cleanPrize({ poolPercent: 0, splits: [100] })).toThrow(/1 to 100/);
    expect(() => cleanPrize({ poolPercent: 100, splits: [50, 30, 10] })).toThrow(/add up to 100/);
    expect(() => cleanPrize({ poolPercent: 100, splits: [40, 60] })).toThrow(/lower place/);
    expect(() => cleanPrize({ poolPercent: 100, splits: [40, 30, 20, 10] })).toThrow(/3rd at most/);
  });

  it("builds the pool and splits it, leftover cents to 1st", () => {
    expect(poolFrom(28_000, { poolPercent: 75, splits: [100] })).toBe(21_000);
    expect(payoutsFor(10_001, [50, 30, 20])).toEqual([5_001, 3_000, 2_000]);
    expect(payoutsFor(1_000, [34, 33, 33])).toEqual([340, 330, 330]);
  });

  it("splits a shared 3rd place", () => {
    const won = winnings(
      [
        { place: 1, teamId: "a" },
        { place: 2, teamId: "b" },
        { place: 3, teamId: "c" },
        { place: 3, teamId: "d" },
      ],
      [5_000, 3_000, 2_001],
    );
    expect([...won]).toEqual([
      ["a", 5_000],
      ["b", 3_000],
      ["c", 1_001],
      ["d", 1_000],
    ]);
  });

  it("reads and writes splits", () => {
    expect(parseSplits("50/30/20")).toEqual([50, 30, 20]);
    expect(parseSplits("60%, 40%")).toEqual([60, 40]);
    expect(describeSplits([50, 30, 20])).toBe("1st 50% · 2nd 30% · 3rd 20%");
  });
});
