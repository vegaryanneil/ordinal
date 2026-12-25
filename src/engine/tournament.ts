import { buildEvent, type EventConfig } from "./formats";
import type { Address } from "../shared/address";
import type { Court, Player, Team, TournamentState } from "./types";

export function emptyTournament(opts: {
  id: string;
  name: string;
  venue: string;
  address?: Address;
  timeZone?: string;
  dates: string;
  courts: number;
  startDate?: string;
  endDate?: string;
}): TournamentState {
  const courts: Court[] = Array.from({ length: opts.courts }, (_, i) => ({ id: `c${i + 1}`, name: `Court ${i + 1}`, available: true }));
  return {
    id: opts.id,
    name: opts.name,
    venue: opts.venue,
    ...(opts.address ? { address: opts.address } : {}),
    ...(opts.timeZone ? { timeZone: opts.timeZone } : {}),
    dates: opts.dates,
    ...(opts.startDate ? { startDate: opts.startDate, endDate: opts.endDate ?? opts.startDate } : {}),
    players: {},
    teams: {},
    events: [],
    stages: {},
    matches: {},
    results: {},
    courts,
    assignments: {},
    finishedAt: {},
    settings: { autoDispatch: true, restMinutes: 10, autoConfirmMinutes: 10 },
  };
}

export function addPlayers(s: TournamentState, players: Player[]): TournamentState {
  const map = { ...s.players };
  for (const p of players) map[p.id] = p;
  return { ...s, players: map };
}

/**
 * Adds an event. `entries` lists each team's player ids in seed order; team
 * names are built from player names.
 */
export function addEvent(s: TournamentState, cfg: Omit<EventConfig, "teamIds">, entries: string[][]): TournamentState {
  const teams: Team[] = entries.map((playerIds, i) => ({
    id: `${cfg.id}-t${i + 1}`,
    eventId: cfg.id,
    seed: i + 1,
    playerIds,
    name: playerIds.map((p) => s.players[p]?.name ?? p).join(" / "),
  }));
  const built = buildEvent({ ...cfg, teamIds: teams.map((t) => t.id) });
  return {
    ...s,
    teams: { ...s.teams, ...Object.fromEntries(teams.map((t) => [t.id, t])) },
    events: [...s.events, built.event],
    stages: { ...s.stages, ...Object.fromEntries(built.stages.map((st) => [st.id, st])) },
    matches: { ...s.matches, ...Object.fromEntries(built.matches.map((m) => [m.id, m])) },
  };
}

export function removeEvent(s: TournamentState, eventId: string): TournamentState {
  const keep = <T extends { eventId: string }>(rec: Record<string, T>) =>
    Object.fromEntries(Object.entries(rec).filter(([, v]) => v.eventId !== eventId));
  const matches = keep(s.matches);
  return {
    ...s,
    events: s.events.filter((e) => e.id !== eventId),
    teams: keep(s.teams),
    stages: keep(s.stages),
    matches,
    results: Object.fromEntries(Object.entries(s.results).filter(([id]) => matches[id])),
    assignments: Object.fromEntries(Object.entries(s.assignments).filter(([id]) => matches[id])),
    finishedAt: Object.fromEntries(Object.entries(s.finishedAt).filter(([id]) => matches[id])),
  };
}

/** Small seeded PRNG so demos and tests are repeatable. */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
