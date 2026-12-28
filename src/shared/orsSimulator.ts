import { current, DEV_MAX, DEV_MIN, ORS_MAX, ORS_MIN, PLACEMENT_MATCHES, rateMatch, VOL_START, type PlayerChange, type RatingState } from "./ors";

// "What if" matches for the ORS simulator, rated by the same code as real ones.

export interface SimPlayer {
  rating: number;
  /** 1–100, as shown next to a rating. */
  reliability: number;
}

export interface SimResult {
  /** In the order given: side one, then side two. */
  players: (PlayerChange & { reliabilityAfter: number })[];
  /** Side one's view: predicted and actual share of the points, and the chance they had of winning. */
  expectedPoints: number;
  winChance: number;
  pointShare: number;
  won: boolean;
}

const deviationOf = (reliability: number) => DEV_MIN + (1 - reliability / 100) * (DEV_MAX - DEV_MIN);
const reliabilityOf = (deviation: number) => Math.max(1, Math.min(100, 100 * (1 - (deviation - DEV_MIN) / (DEV_MAX - DEV_MIN))));

/** The first thing wrong with the ratings, or null. */
export function simPlayerProblem(p: SimPlayer): string | null {
  if (!(p.rating >= ORS_MIN && p.rating <= ORS_MAX)) return `Ratings go from ${ORS_MIN.toFixed(3)} to ${ORS_MAX.toFixed(3)}.`;
  if (!(p.reliability >= 1 && p.reliability <= 100)) return "Reliability goes from 1 to 100.";
  return null;
}

export function simGameProblem([a, b]: [number, number]): string | null {
  if (![a, b].every((n) => Number.isInteger(n) && n >= 0 && n <= 99)) return "Enter both scores, from 0 to 99.";
  return a === b ? "A game can't end in a tie." : null;
}

/** How one match would move everyone in it. All players count as past placement. */
export function simulateMatch(sides: [SimPlayer[], SimPlayer[]], games: [number, number][]): SimResult {
  const keys = sides.map((ps, s) => ps.map((_, i) => `${s}:${i}`)) as [string[], string[]];
  const states = new Map<string, RatingState>();
  sides.forEach((ps, s) =>
    ps.forEach((p, i) =>
      states.set(keys[s][i], { rating: p.rating, deviation: deviationOf(p.reliability), volatility: VOL_START, matches: PLACEMENT_MATCHES, lastPlayedAt: null }),
    ),
  );
  const out = rateMatch({ sideA: keys[0], sideB: keys[1], games, at: 0 }, (k) => states.get(k)!, () => {});
  const first = out.changes[0].why;
  return {
    players: out.changes.map((c) => ({ ...c, reliabilityAfter: reliabilityOf(c.why.deviationAfter) })),
    expectedPoints: first.expectedPoints,
    winChance: first.winChance,
    pointShare: first.pointShare,
    won: games.filter(([a, b]) => a > b).length * 2 !== games.length ? games.filter(([a, b]) => a > b).length * 2 > games.length : first.pointShare > 0.5,
  };
}

/** Where a rating stands after this many months without a match. */
export function simulateTimeOff(p: SimPlayer, months: number): SimPlayer {
  const DAY = 86_400_000;
  const r = current({ rating: p.rating, deviation: deviationOf(p.reliability), volatility: VOL_START, matches: PLACEMENT_MATCHES, lastPlayedAt: 0 }, months * (365 / 12) * DAY);
  return { rating: r.rating, reliability: reliabilityOf(r.deviation) };
}
