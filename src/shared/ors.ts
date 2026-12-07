// Ordinal Rating System (ORS).
//
// A points-based rating on the familiar 2.000–8.000 scale, in the same family
// as Elo/Glicko. It is Ordinal's own system: inspired by the publicly described
// ideas behind DUPR, not DUPR's (unpublished) formula, and not a DUPR rating.
//
// How a match moves a rating:
// 1. Each side has a rating: a player's own (singles) or the average of the
//    two partners (doubles).
// 2. From the gap between the sides we predict what share of the points each
//    side should win (EXPECTED_SCALE below).
// 3. Each player moves by K × (actual share − expected share). So a close loss
//    to a much stronger team can raise your rating, and a narrow win over a
//    much weaker one can lower it.
// 4. K depends on how sure we are of the player's rating (their "deviation"):
//    new or long-inactive players move a lot, established ones a little.
// 5. Gap rule: when one side is GAP_RULE or more above the other and wins,
//    nobody's rating changes. Upsets always count.
//
// Every match also makes us surer of the player's rating (deviation shrinks);
// time without matches makes us less sure (deviation grows again), which is
// what "reliability" reports.

export const ORS_MIN = 2;
export const ORS_MAX = 8;
/** Starting rating for players with nothing else to go on. */
export const DEFAULT_RATING = 3.5;
/** Rating gap at or above which a favorite's win changes nothing. */
export const GAP_RULE = 0.5;
/** Rating gap (in rating points) that shifts the expected point share by a factor of e. */
export const EXPECTED_SCALE = 0.5;

/** Deviation: how unsure we are of a rating, in rating points. */
export const DEV_MAX = 1.0; // brand new, no information
export const DEV_SEEDED = 0.5; // started from a self-reported DUPR
export const DEV_MIN = 0.06; // as sure as we get
/** Each counted match makes us this much surer (deviation × this). */
const DEV_SHRINK = 0.88;
/** Deviation² added per day without a match (≈ 6 months takes a settled rating to ~60% reliable). */
const DEV_GROWTH_PER_DAY = 0.00048;
/** Movement per unit of (actual − expected) point share, for the least and most certain ratings. */
const K_MIN = 0.12;
const K_MAX = 1.0;
/** Reliability at or above this is no longer provisional. */
export const RELIABLE_AT = 60;

const DAY = 86_400_000;

export type RatingKind = "doubles" | "singles";

export interface RatingState {
  rating: number;
  deviation: number;
  matches: number;
  lastPlayedAt: number | null;
}

export function newRating(seed?: number | null): RatingState {
  return seed != null && Number.isFinite(seed)
    ? { rating: clampRating(seed), deviation: DEV_SEEDED, matches: 0, lastPlayedAt: null }
    : { rating: DEFAULT_RATING, deviation: DEV_MAX, matches: 0, lastPlayedAt: null };
}

export const clampRating = (r: number) => Math.min(ORS_MAX, Math.max(ORS_MIN, r));
const round3 = (r: number) => Math.round(r * 1000) / 1000;

/** Share of the points side A is expected to win against side B (0–1). */
export function expectedShare(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.exp(-(ratingA - ratingB) / EXPECTED_SCALE));
}

/** How much a rating can move per unit of surprise, given how sure we are of it. */
export function kFactor(deviation: number): number {
  const t = (Math.min(DEV_MAX, Math.max(DEV_MIN, deviation)) - DEV_MIN) / (DEV_MAX - DEV_MIN);
  return K_MIN + (K_MAX - K_MIN) * t;
}

/** Deviation after `days` without playing. */
export function ageDeviation(deviation: number, days: number): number {
  if (days <= 0) return deviation;
  return Math.min(DEV_MAX, Math.sqrt(deviation * deviation + DEV_GROWTH_PER_DAY * days));
}

/** 1–100: how much to trust a rating (100 = as sure as we get). */
export function reliability(deviation: number): number {
  const t = 1 - (Math.min(DEV_MAX, Math.max(DEV_MIN, deviation)) - DEV_MIN) / (DEV_MAX - DEV_MIN);
  return Math.max(1, Math.min(100, Math.round(t * 100)));
}

/** A rating as it stands `now` (deviation grows while a player is inactive). */
export function current(r: RatingState, now: number): RatingState {
  if (r.lastPlayedAt == null) return r;
  return { ...r, deviation: ageDeviation(r.deviation, (now - r.lastPlayedAt) / DAY) };
}

export interface MatchInput {
  /** Player keys on each side (1 for singles, 2 for doubles). */
  sideA: string[];
  sideB: string[];
  /** Game scores, A's points first. */
  games: [number, number][];
  at: number;
}

export interface PlayerChange {
  key: string;
  before: number;
  after: number;
  change: number;
  /** Rating used for the expected score (after aging for inactivity). */
  deviationBefore: number;
}

export interface MatchOutcome {
  counted: boolean;
  /** Why it didn't count. */
  reason?: "gap" | "no_points";
  sideRating: [number, number];
  expectedA: number;
  actualA: number;
  changes: PlayerChange[];
}

/**
 * Rates one match. `get` returns each player's current state (creating it if
 * needed); the returned changes are already applied through `set`.
 */
export function rateMatch(m: MatchInput, get: (key: string) => RatingState, set: (key: string, r: RatingState) => void): MatchOutcome {
  const aged = (key: string) => {
    const r = get(key);
    return r.lastPlayedAt == null ? r : { ...r, deviation: ageDeviation(r.deviation, (m.at - r.lastPlayedAt) / DAY) };
  };
  const a = m.sideA.map(aged);
  const b = m.sideB.map(aged);
  const avg = (xs: RatingState[]) => xs.reduce((s, x) => s + x.rating, 0) / xs.length;
  const ra = avg(a);
  const rb = avg(b);
  const pa = m.games.reduce((s, g) => s + g[0], 0);
  const pb = m.games.reduce((s, g) => s + g[1], 0);
  const expectedA = expectedShare(ra, rb);
  const base = { sideRating: [round3(ra), round3(rb)] as [number, number], expectedA };
  if (pa + pb === 0) return { ...base, counted: false, reason: "no_points", actualA: 0.5, changes: [] };
  const actualA = pa / (pa + pb);

  // Who won the match: most games, then most points.
  const gamesA = m.games.filter((g) => g[0] > g[1]).length;
  const gamesB = m.games.filter((g) => g[1] > g[0]).length;
  const aWon = gamesA !== gamesB ? gamesA > gamesB : pa > pb;
  const favoriteWon = (ra - rb >= GAP_RULE && aWon) || (rb - ra >= GAP_RULE && !aWon);

  const changes: PlayerChange[] = [];
  const apply = (keys: string[], states: RatingState[], surprise: number) => {
    keys.forEach((key, i) => {
      const s = states[i];
      const delta = favoriteWon ? 0 : kFactor(s.deviation) * surprise;
      const after = round3(clampRating(s.rating + delta));
      changes.push({ key, before: round3(s.rating), after, change: round3(after - s.rating), deviationBefore: s.deviation });
      set(key, {
        rating: after,
        // A gap-rule match still tells us the player is active, but not much about their level.
        deviation: favoriteWon ? s.deviation : Math.max(DEV_MIN, s.deviation * DEV_SHRINK),
        matches: s.matches + (favoriteWon ? 0 : 1),
        lastPlayedAt: m.at,
      });
    });
  };
  apply(m.sideA, a, actualA - expectedA);
  apply(m.sideB, b, expectedA - actualA);
  return favoriteWon ? { ...base, counted: false, reason: "gap", actualA, changes } : { ...base, counted: true, actualA, changes };
}
