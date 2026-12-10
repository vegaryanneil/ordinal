// Moneyball (prize-money) divisions. A share of the division fees players pay
// goes into a prize pool, split between the top finishers. Ordinal shows the
// pool and who won what; the director pays the winners outside the app.
//
// The pool grows as players pay and is frozen when the bracket is drawn.

export interface PrizeConfig {
  /** Share of division fees paid that goes into the pool, 1–100. */
  poolPercent: number;
  /** Percent of the pool for 1st, 2nd, 3rd (1–3 places, adding up to 100). */
  splits: number[];
}

/** Frozen on the bracket when it's drawn. */
export interface EventPrize {
  currency: string;
  poolCents: number;
  /** Cents for 1st, 2nd, 3rd. */
  payouts: number[];
}

export const DEFAULT_PRIZE: PrizeConfig = { poolPercent: 100, splits: [50, 30, 20] };

/** Validates director input; null turns prize money off. Throws a readable message. */
export function cleanPrize(input: unknown): PrizeConfig | null {
  if (input === null) return null;
  if (typeof input !== "object") throw new Error("Invalid prize settings.");
  const { poolPercent, splits } = input as Record<string, unknown>;
  if (typeof poolPercent !== "number" || !Number.isInteger(poolPercent) || poolPercent < 1 || poolPercent > 100)
    throw new Error("The share of fees for the prize pool must be a whole percent from 1 to 100.");
  if (!Array.isArray(splits) || splits.length < 1 || splits.length > 3) throw new Error("Pay out 1st, 2nd and 3rd at most.");
  if (!splits.every((s) => typeof s === "number" && Number.isInteger(s) && s >= 0 && s <= 100)) throw new Error("Each place's share must be a whole percent.");
  if (splits.reduce((a, b) => a + b, 0) !== 100) throw new Error("The places' shares must add up to 100%.");
  if (splits.some((s, i) => i > 0 && s > splits[i - 1])) throw new Error("A lower place can't get more than a higher one.");
  return { poolPercent, splits: [...splits] };
}

/** The pool from the fees collected. */
export function poolFrom(collectedCents: number, cfg: PrizeConfig): number {
  return Math.floor((collectedCents * cfg.poolPercent) / 100);
}

/** Each place's cut of the pool, in cents; any leftover cent goes to 1st. */
export function payoutsFor(poolCents: number, splits: number[]): number[] {
  const out = splits.map((s) => Math.floor((poolCents * s) / 100));
  if (out.length) out[0] += poolCents - out.reduce((a, b) => a + b, 0);
  return out;
}

/**
 * What each placed team wins. Teams sharing a place (two 3rds when there's no
 * 3rd-place match) split that place's money.
 */
export function winnings(placements: { place: number; teamId: string }[], payouts: number[]): Map<string, number> {
  const out = new Map<string, number>();
  for (let place = 1; place <= payouts.length; place++) {
    const tied = placements.filter((p) => p.place === place);
    if (!tied.length) continue;
    const each = Math.floor(payouts[place - 1] / tied.length);
    tied.forEach((p, i) => out.set(p.teamId, each + (i === 0 ? payouts[place - 1] - each * tied.length : 0)));
  }
  return out;
}

const ORD = ["1st", "2nd", "3rd"];
export const placeLabel = (i: number) => ORD[i] ?? `${i + 1}th`;

/** "1st 50% · 2nd 30% · 3rd 20%" */
export function describeSplits(splits: number[]): string {
  return splits.map((s, i) => `${placeLabel(i)} ${s}%`).join(" · ");
}

/** Parses "50/30/20" (or "50 30 20", "60,40"). */
export function parseSplits(text: string): number[] {
  return text
    .split(/[\s/,]+/)
    .filter(Boolean)
    .map((t) => Number(t.replace(/%$/, "")));
}
