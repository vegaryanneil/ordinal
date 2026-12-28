import { describe, expect, it } from "vitest";
import { expectation, RatingBook, reliability } from "./ors";
import { simGameProblem, simPlayerProblem, simulateMatch, simulateTimeOff } from "./orsSimulator";

const p = (rating: number, rel = 75) => ({ rating, reliability: rel });

describe("ORS simulator", () => {
  it("moves all four players, winners up and losers down", () => {
    const r = simulateMatch([[p(4), p(3.5)], [p(3.8), p(3.6)]], [[11, 3]]);
    expect(r.players).toHaveLength(4);
    expect(r.players.map((x) => Math.sign(x.change))).toEqual([1, 1, -1, -1]);
    expect(r.players.map((x) => x.before)).toEqual([4, 3.5, 3.8, 3.6]);
    for (const x of r.players) expect(x.after - x.before).toBeCloseTo(x.change, 3);
    expect(r.pointShare).toBeCloseTo(11 / 14, 3);
    expect(r.won).toBe(true);
    expect(r.expectedPoints).toBeCloseTo(expectation(3.75, 3.7, 0.295).points, 3);
  });

  it("matches what a real match would do", () => {
    // Four rated players, straight out of placement; then one more match, both ways.
    const book = new RatingBook((k) => ({ a: 4, b: 3.7, c: 3.9, d: 3.6 })[k]);
    for (let i = 0; i < 5; i++) book.rate({ sideA: ["a", "b"], sideB: ["c", "d"], games: [[11, i % 2 ? 8 : 9]], at: 1000 + i });
    const s = (k: string) => ({ rating: book.get(k).rating, reliability: 100 * (1 - (book.get(k).deviation - 0.06) / 0.94) });
    const sim = simulateMatch([[s("a"), s("b")], [s("c"), s("d")]], [[11, 3]]);
    const real = book.rate({ sideA: ["a", "b"], sideB: ["c", "d"], games: [[11, 3]], at: 1010 });
    // (Real ones also have older matches fading, shown on their own.)
    real.changes.forEach((c, i) => expect(sim.players[i].change).toBeCloseTo(c.change - c.why.faded!, 2));
  });

  it("swings less for the more reliable partner, and shows reliability going up", () => {
    const r = simulateMatch([[p(4, 95), p(4, 40)], [p(4), p(4)]], [[11, 5], [11, 6]]);
    expect(r.players[0].change).toBeLessThan(r.players[1].change / 5);
    expect(r.players[1].reliabilityAfter).toBeGreaterThan(40);
    expect(reliability(0.06)).toBe(100);
  });

  it("handles singles, a loss that beats expectations, and split games", () => {
    const close = simulateMatch([[p(3)], [p(4.5)]], [[9, 11]]);
    expect(close.won).toBe(false);
    expect(close.players[0].change).toBeGreaterThan(0);
    expect(simulateMatch([[p(4)], [p(4)]], [[11, 2], [9, 11], [9, 11]]).won).toBe(false);
    expect(simulateMatch([[p(4)], [p(4)]], [[11, 2], [9, 11]]).won).toBe(true); // on points
  });

  it("explains bad input", () => {
    expect(simPlayerProblem(p(4))).toBeNull();
    for (const bad of [p(1.9), p(8.1), p(NaN), p(4, 0), p(4, 101), p(4, NaN)]) expect(simPlayerProblem(bad)).toBeTruthy();
    expect(simGameProblem([11, 3])).toBeNull();
    for (const bad of [[11, 11], [NaN, 3], [-1, 11], [100, 3], [11.5, 3]] as [number, number][]) expect(simGameProblem(bad)).toBeTruthy();
  });

  it("shows what time off does", () => {
    expect(simulateTimeOff(p(4, 80), 6)).toEqual({ rating: 4, reliability: expect.closeTo(56.6, 1) });
    expect(simulateTimeOff(p(4, 80), 12)).toEqual({ rating: 3.972, reliability: expect.closeTo(40, 1) });
    expect(simulateTimeOff(p(4, 80), 24).rating).toBeCloseTo(3.736, 2);
  });
});
