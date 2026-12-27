// ORS borders: the frame around a player's profile picture. It follows their
// best current ORS (doubles or singles), so it goes up and down with the rating.
// Names and artwork are Ordinal's own.

export interface Tier {
  level: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  name: string;
  /** Lowest ORS with this border. */
  min: number;
}

export const TIERS: readonly Tier[] = [
  { level: 1, name: "Baseline", min: 2 },
  { level: 2, name: "Rally", min: 3 },
  { level: 3, name: "Drive", min: 3.5 },
  { level: 4, name: "Smash", min: 4 },
  { level: 5, name: "Blaze", min: 4.5 },
  { level: 6, name: "Storm", min: 5 },
  { level: 7, name: "Nova", min: 5.5 },
  { level: 8, name: "Zenith", min: 6 },
];

type Rated = { rating: number; placement?: unknown } | null;

/** The better of someone's ratings; null until one is past its placement matches. */
export function bestRating(r: { doubles: Rated; singles: Rated }): number | null {
  const known = [r.doubles, r.singles].flatMap((x) => (x && !x.placement ? [x.rating] : []));
  return known.length ? Math.max(...known) : null;
}

/** Compared at the three decimals people see, so a shown 4.000 always has the 4.0 border. */
export function tierFor(rating: number | null): Tier | null {
  if (rating === null) return null;
  const shown = Math.round(rating * 1000) / 1000;
  return [...TIERS].reverse().find((t) => shown >= t.min) ?? TIERS[0];
}

export const nextTier = (t: Tier | null): Tier | null => (t ? (TIERS[t.level] ?? null) : null);

export const tierRange = (t: Tier) => (t.level === 1 ? `Under ${TIERS[1].min.toFixed(1)}` : nextTier(t) ? `${t.min.toFixed(1)}+` : `${t.min.toFixed(1)} and up`);
