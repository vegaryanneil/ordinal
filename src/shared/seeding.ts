// Auto-seeding: orders a division's teams by their combined rating, best first.
// A team's total is the sum of its players' ratings from the chosen source
// (ORS, DUPR, or the higher of the two for each player). Teams with a player
// who has no rating (or no partner yet) can't be totalled fairly, so they go
// after every rated team, in their current order.

import type { RatingSource } from "./eligibility";

export interface SeedPlayer {
  ors: number | null;
  dupr: number | null;
}

export interface SeedTeam {
  id: string;
  /** One slot per spot on the team; null = spot not filled yet. */
  players: (SeedPlayer | null)[];
}

export function playerRating(p: SeedPlayer, source: RatingSource): number | null {
  if (source === "ors") return p.ors;
  if (source === "dupr") return p.dupr;
  const known = [p.ors, p.dupr].filter((r): r is number => r !== null);
  return known.length ? Math.max(...known) : null;
}

/** The team's combined rating, or null if any spot is empty or unrated. */
export function teamTotal(t: SeedTeam, source: RatingSource): number | null {
  let total = 0;
  for (const p of t.players) {
    const r = p ? playerRating(p, source) : null;
    if (r === null) return null;
    total += r;
  }
  return Math.round(total * 1000) / 1000;
}

/** Team ids, best seed first. Ties keep the teams' current order. */
export function rankTeams(teams: SeedTeam[], source: RatingSource): { order: string[]; unrated: number } {
  const scored = teams.map((t, i) => ({ id: t.id, i, total: teamTotal(t, source) }));
  const rated = scored.filter((t) => t.total !== null).sort((a, b) => b.total! - a.total! || a.i - b.i);
  const unrated = scored.filter((t) => t.total === null);
  return { order: [...rated, ...unrated].map((t) => t.id), unrated: unrated.length };
}
