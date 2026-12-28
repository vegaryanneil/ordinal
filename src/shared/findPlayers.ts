import type { ClubBrand, OrsTag, RatingKind } from "./api";

// Find players: how closely a search matches a name, club or city. Every word
// typed has to match a different word, in any order, so "To", "Oh", "T" and
// "Oh Tony" all find Tony Oh.

export interface PlayerFilters {
  name: string;
  club: string;
  city: string;
  /** Two-letter code. */
  state: string;
}

export interface FoundPlayer {
  id: string;
  name: string;
  isMe: boolean;
  photoId: string | null;
  ratings: { doubles: OrsTag; singles: OrsTag };
  /** "Austin, TX", if they added it. */
  place: string | null;
  /** Clubs they belong to or have signed up to play at. */
  clubs: ClubBrand[];
}

/** The most players one search shows. */
export const FIND_PLAYERS_MAX = 50;

/** Lower case, no accents or punctuation: "José O'Brien-Oh" is jose obrien oh. */
const words = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\p{M}'’.]/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** One letter wrong, missing, extra or swapped with its neighbour. */
function oneSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const rest = (s: string, from: number) => s.slice(from);
  return (
    rest(a, i + 1) === rest(b, i + 1) || // wrong
    rest(a, i + 1) === rest(b, i) || // extra
    rest(a, i) === rest(b, i + 1) || // missing
    (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(a, i + 2) === rest(b, i + 2)) // swapped
  );
}

/** 4 the whole word, 3 its start, 2 somewhere inside (two letters or more), 1 a likely typo, 0 no match. */
function wordScore(q: string, w: string): number {
  if (q === w) return 4;
  if (w.startsWith(q)) return 3;
  if (q.length >= 2 && w.includes(q)) return 2;
  if (q.length >= 4 && (oneSlip(q, w) || oneSlip(q, w.slice(0, q.length)))) return 1;
  return 0;
}

/** The best total from giving each typed word its own word; -1 if one has none left. */
function assign(qs: string[], ws: string[], used: number, i = 0): number {
  if (i === qs.length) return 0;
  let best = -1;
  for (let j = 0; j < ws.length; j++) {
    if (used & (1 << j)) continue;
    const s = wordScore(qs[i], ws[j]);
    if (!s) continue;
    const rest = assign(qs, ws, used | (1 << j), i + 1);
    if (rest >= 0) best = Math.max(best, s + rest);
  }
  return best;
}

/** At or above this, a match is real; below it, a guess at a typo. */
export const REAL_MATCH = 200;

/** How closely a search matches; higher is closer, 0 is no match. An empty search matches nothing. */
export function closeness(query: string, text: string): number {
  const qs = words(query).slice(0, 6);
  const ws = words(text).slice(0, 12);
  if (!qs.length || !ws.length) return 0;
  const q = qs.join("");
  const t = ws.join("");
  const total = assign(qs, ws, 0);
  // Typed without the space ("tonyoh").
  if (total < 0) return qs.length === 1 && q.length >= 4 && t.startsWith(q) ? 250 : 0;
  const typo = qs.some((x) => ws.every((w) => wordScore(x, w) < 2));
  // Better kinds of match first, then how much of the name was typed, then a start that lines up.
  const score = (total / qs.length) * 100 + Math.min(1, q.length / t.length) * 50 + (t.startsWith(q) ? 10 : 0);
  return typo ? score / 3 : score; // a third of the most a typo can score stays under REAL_MATCH
}

// ---- Top 25: the highest ORS in the country, a region or a state ----

export const TOP_PLAYERS = 25;

/** The four regions the US Census Bureau uses. Puerto Rico isn't in one. */
export const REGIONS: Record<string, { name: string; states: string[] }> = {
  northeast: { name: "Northeast", states: "CT ME MA NH NJ NY PA RI VT".split(" ") },
  midwest: { name: "Midwest", states: "IL IN IA KS MI MN MO NE ND OH SD WI".split(" ") },
  south: { name: "South", states: "AL AR DE DC FL GA KY LA MD MS NC OK SC TN TX VA WV".split(" ") },
  west: { name: "West", states: "AK AZ CA CO HI ID MT NV NM OR UT WA WY".split(" ") },
};

export interface TopPlayer extends Omit<FoundPlayer, "clubs" | "ratings"> {
  /** Players whose ratings look the same share a rank: 1, 2, 2, 4. */
  rank: number;
  rating: NonNullable<OrsTag>;
}

export interface TopPlayers {
  kind: RatingKind;
  players: TopPlayer[];
}
