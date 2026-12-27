import type { ActiveLeague, LeagueSummary } from "./league";

// Find events: first pick tournaments or leagues, then narrow the list down.

export type FindType = "tournaments" | "leagues";

/** What the address says to look for. Links from before leagues were here have filters but no type: those are tournaments. */
export function findType(params: URLSearchParams): FindType | null {
  const t = params.get("type");
  if (t === "tournaments" || t === "leagues") return t;
  return ["q", "state", "city", "when", "open"].some((k) => params.get(k)) ? "tournaments" : null;
}

export interface LeagueFilters {
  name: string;
  state: string;
  city: string;
}

/** A league in the results: one of yours (you can open it), or someone else's in season. */
export type FoundLeague = { mine: LeagueSummary; active?: undefined } | { mine?: undefined; active: ActiveLeague };

/** Your leagues that aren't over, then everyone else's in season. */
export function allLeagues(mine: LeagueSummary[], active: ActiveLeague[]): FoundLeague[] {
  const live = new Set(active.map((a) => a.id));
  return [...mine.filter((l) => l.nextNight || live.has(l.id)).map((l) => ({ mine: l })), ...active.filter((a) => !a.id).map((a) => ({ active: a }))];
}

export const leaguePlace = (f: FoundLeague) => {
  const l = f.mine ?? f.active;
  return { state: l.state, label: [l.city, l.state].filter(Boolean).join(", ") };
};

export function matchesLeague(f: FoundLeague, by: LeagueFilters): boolean {
  const { state, label } = leaguePlace(f);
  if (by.state && state !== by.state) return false;
  if (by.city && label.toLowerCase() !== by.city.toLowerCase()) return false;
  return (f.mine ?? f.active).name.toLowerCase().includes(by.name.trim().toLowerCase());
}
