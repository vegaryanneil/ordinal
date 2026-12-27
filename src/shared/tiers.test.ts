import { describe, expect, it } from "vitest";
import { bestRating, nextTier, tierFor, tierRange, TIERS } from "./tiers";

describe("ORS borders", () => {
  it("goes by the rating people see", () => {
    const name = (r: number | null) => tierFor(r)?.name ?? null;
    expect([null, 2, 2.999, 3, 3.499, 3.5, 4, 4.5, 5, 5.5, 5.999, 6, 8].map(name)).toEqual([
      null, "Baseline", "Baseline", "Rally", "Rally", "Drive", "Smash", "Blaze", "Storm", "Nova", "Nova", "Zenith", "Zenith",
    ]);
    expect(name(3.9996)).toBe("Smash"); // shown as 4.000
    expect(name(3.9994)).toBe("Drive");
  });

  it("uses the better rating, and none while still placing", () => {
    const r = (rating: number, placement: object | null = null) => ({ rating, placement });
    expect(bestRating({ doubles: null, singles: null })).toBeNull();
    expect(bestRating({ doubles: r(3.2), singles: r(4.1) })).toBe(4.1);
    expect(bestRating({ doubles: r(3.2), singles: r(4.1, { played: 2, of: 5 }) })).toBe(3.2);
    expect(tierFor(bestRating({ doubles: r(5, { played: 1, of: 5 }), singles: null }))).toBeNull();
  });

  it("knows what comes next", () => {
    expect(nextTier(TIERS[0])!.name).toBe("Rally");
    expect(nextTier(TIERS[7])).toBeNull();
    expect([TIERS[0], TIERS[3], TIERS[7]].map(tierRange)).toEqual(["Under 3.0", "4.0+", "6.0 and up"]);
    TIERS.forEach((t, i) => expect(t.level).toBe(i + 1));
  });
});
