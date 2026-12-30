import { describe, expect, it } from "vitest";
import { countAt } from "./CountUp";

describe("countAt", () => {
  it("starts at the old value and lands exactly on the new one", () => {
    expect(countAt(0, 172, 0)).toBe(0);
    expect(countAt(0, 172, 1)).toBe(172);
    expect(countAt(5, 3, 1)).toBe(3);
    expect(countAt(0, 123_456, 1.2, 100)).toBe(123_456); // odd cents survive whole-dollar steps
  });

  it("only climbs, in whole steps, and never passes the value", () => {
    let last = 0;
    for (let t = 0; t < 1; t += 0.01) {
      const v = countAt(0, 430_000, t, 100);
      expect(v % 100).toBe(0);
      expect(v).toBeGreaterThanOrEqual(last);
      expect(v).toBeLessThanOrEqual(430_000);
      last = v;
    }
  });
});
