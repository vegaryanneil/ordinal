import { buildEvent, type EventConfig } from "./formats";
import { Resolver } from "./resolve";
import { dispatch, eventHold } from "./scheduler";
import type { Court, GameScore, Id, Player, ScoringRules, Team, TournamentState } from "./types";

// Schedule simulator: a what-if run of the rest of the tournament.
//
// It plays the tournament forward on a copy of the state, using the real
// dispatcher (court blocks, start times, rest, one match per player at a time),
// so its projections follow the same rules as the live day. Each match lasts its
// expected length; the better seed wins (results don't change the shape of a
// bracket, only who is in it). Nothing is saved: the director tries changes
// (courts, start times, blocks, rest, match length) and applies the ones they like.

export interface SimTiming {
  /** Minutes for one game to 11, including warm-up; longer games scale with points. */
  minutesPerGame: number;
  /** Minutes between matches on a court (clearing, calling the next teams). */
  changeoverMinutes: number;
}

export const DEFAULT_TIMING: SimTiming = { minutesPerGame: 12, changeoverMinutes: 3 };

/** Expected minutes a match holds its court. Best of 3 averages 2.5 games. */
export function matchMinutes(rules: ScoringRules, t: SimTiming = DEFAULT_TIMING): number {
  const games = rules.gamesToWin === 2 ? 2.5 : 1;
  return Math.round(games * t.minutesPerGame * (rules.pointsToWin / 11) + t.changeoverMinutes);
}

/** A change to try. Every field is optional; absent = as it is now. */
export interface Scenario {
  /** Open or close courts. */
  courtsOpen?: Record<Id, boolean>;
  /** Hypothetical extra courts (e.g. renting two more). */
  extraCourts?: number;
  restMinutes?: number;
  /** Courts each bracket keeps to itself; 0 = any open court. */
  courtsPerBracket?: number;
  events?: Record<Id, { callFrom?: number | null; courtIds?: Id[] | null; paused?: boolean }>;
}

/** Applies a scenario to a copy of the state. */
export function applyScenario(s: TournamentState, sc: Scenario): TournamentState {
  const courts: Court[] = s.courts.map((c) => (sc.courtsOpen && c.id in sc.courtsOpen ? { ...c, available: sc.courtsOpen[c.id] } : c));
  for (let i = 0; i < (sc.extraCourts ?? 0); i++) courts.push({ id: `sim-c${i + 1}`, name: `Court ${s.courts.length + i + 1}`, available: true });
  const events = s.events.map((e) => {
    const ch = sc.events?.[e.id];
    if (!ch) return e;
    return {
      ...e,
      ...(ch.callFrom !== undefined ? { callFrom: ch.callFrom } : {}),
      ...(ch.courtIds !== undefined ? { courtIds: ch.courtIds ?? undefined } : {}),
      ...(ch.paused !== undefined ? { paused: ch.paused } : {}),
    };
  });
  return {
    ...s,
    courts,
    events,
    settings: {
      ...s.settings,
      ...(sc.restMinutes !== undefined ? { restMinutes: sc.restMinutes } : {}),
      ...(sc.courtsPerBracket !== undefined ? { courtsPerBracket: sc.courtsPerBracket } : {}),
    },
  };
}

/** A division that isn't drawn yet, to plan for as if it were. */
export interface PlannedEvent {
  config: Omit<EventConfig, "teamIds">;
  /** Each team's player ids, in seed order. Use the same id for a player in two divisions so conflicts show. */
  teams: string[][];
  /** Display names for those player ids. */
  names?: Record<string, string>;
}

/** Adds undrawn divisions as if they were drawn now. */
export function addPlannedEvents(s: TournamentState, planned: PlannedEvent[]): TournamentState {
  let out = s;
  for (const p of planned) {
    if (p.teams.length < 2 || out.events.some((e) => e.id === p.config.id)) continue;
    const players: Record<Id, Player> = { ...out.players };
    for (const id of p.teams.flat()) if (!players[id]) players[id] = { id, name: p.names?.[id] ?? "Player" };
    const teams: Team[] = p.teams.map((playerIds, i) => ({
      id: `${p.config.id}-t${i + 1}`,
      eventId: p.config.id,
      seed: i + 1,
      playerIds,
      name: playerIds.map((id) => players[id]?.name ?? "Player").join(" / "),
    }));
    let built;
    try {
      built = buildEvent({ ...p.config, teamIds: teams.map((t) => t.id) });
    } catch {
      continue; // e.g. too few teams for the pools asked for
    }
    out = {
      ...out,
      players,
      teams: { ...out.teams, ...Object.fromEntries(teams.map((t) => [t.id, t])) },
      events: [...out.events, built.event],
      stages: { ...out.stages, ...Object.fromEntries(built.stages.map((st) => [st.id, st])) },
      matches: { ...out.matches, ...Object.fromEntries(built.matches.map((m) => [m.id, m])) },
    };
  }
  return out;
}

export interface CourtSlot {
  matchId: Id;
  courtId: Id;
  eventId: Id;
  /** "Mixed 3.5 #12" */
  label: string;
  start: number;
  end: number;
  /** Already on court when the run started. */
  live: boolean;
}

export interface EventProjection {
  eventId: Id;
  name: string;
  /** Matches that will be played in all (byes and unneeded resets left out). */
  matches: number;
  /** Already final when the run started. */
  played: number;
  /** First simulated match start; null if nothing left to call. */
  firstStart: number | null;
  /** When its last match ends; null if it can't finish (see stuck). */
  finish: number | null;
  /** Why it can't finish, e.g. "Mixed is paused by the director". */
  stuck: string | null;
  /** The longest any one of its matches sits ready with no court, in minutes (a sign of too few courts, or too many brackets starting at once). */
  longestWaitMinutes: number;
  /** Every court it plays on, in court order. */
  courtIds: Id[];
}

export interface CourtProjection {
  courtId: Id;
  name: string;
  open: boolean;
  hypothetical: boolean;
  slots: CourtSlot[];
  busyMinutes: number;
}

export interface SimResult {
  start: number;
  /** Last match ends; null when nothing is left to play. */
  end: number | null;
  events: EventProjection[];
  courts: CourtProjection[];
  /** Minutes with at least one match on court, so nights and gaps between days don't count. */
  playMinutes: number;
  /** Share of open-court time in use while there is play (0–1). */
  utilization: number;
  /** The most brackets on court at the same time. */
  mostBrackets: number;
  /** The run stopped early (safety limit). */
  truncated: boolean;
}

const MIN = 60_000;
const DONE = new Set(["final", "bye", "skipped"]);

/** Plays the rest of the tournament forward from `start`. Pure: the state passed in isn't changed. */
export function simulate(input: TournamentState, start: number, timing: SimTiming = DEFAULT_TIMING): SimResult {
  // Everyone shows up; scores waiting on confirmation count as final.
  let s: TournamentState = {
    ...input,
    settings: { ...input.settings, requireCheckIn: false, autoDispatch: true },
    results: Object.fromEntries(Object.entries(input.results).map(([id, r]) => [id, r.status === "final" ? r : { ...r, status: "final" as const }])),
  };
  const playedAtStart = new Set(Object.keys(s.results));
  const dur = (matchId: Id) => matchMinutes(s.matches[matchId].rules, timing) * MIN;
  const label = (matchId: Id) => `${s.events.find((e) => e.id === s.matches[matchId].eventId)?.name ?? ""} #${s.matches[matchId].number}`;

  // Matches on court now end after their expected length (or soon, if already overdue).
  const ends = new Map<Id, number>();
  const slots: CourtSlot[] = [];
  for (const a of Object.values(s.assignments)) {
    if (!s.matches[a.matchId]) continue;
    const end = Math.max(start + 2 * MIN, a.calledAt + dur(a.matchId));
    ends.set(a.matchId, end);
    slots.push({ matchId: a.matchId, courtId: a.courtId, eventId: s.matches[a.matchId].eventId, label: label(a.matchId), start: Math.min(a.calledAt, start), end, live: true });
  }

  /** Time each match sat ready with only a court missing (not rest or a busy player). */
  const waitMs = new Map<Id, number>();
  const wakes: number[] = []; // rest ending, events opening
  for (const e of s.events) if (e.callFrom && e.callFrom > start) wakes.push(e.callFrom);
  const restMs = s.settings.restMinutes * MIN;
  for (const t of Object.values(s.finishedAt)) if (t + restMs > start) wakes.push(t + restMs);

  let t = start;
  let truncated = false;
  let lastHeld = new Map<Id, string>();
  for (let step = 0; ; step++) {
    if (step > 20_000) {
      truncated = true;
      break;
    }
    const d = dispatch(s, t);
    s = d.state;
    for (const a of d.assigned) {
      const end = t + dur(a.matchId);
      ends.set(a.matchId, end);
      slots.push({ matchId: a.matchId, courtId: a.courtId, eventId: s.matches[a.matchId].eventId, label: label(a.matchId), start: t, end, live: false });
    }
    lastHeld = new Map(d.held.map((h) => [h.matchId, h.reason]));
    // Being in line behind another bracket is the plan, not a wait.
    const courtWaits = d.held.filter((h) => /^Waiting for (a free|one of)|none of them are open/.test(h.reason)).map((h) => h.matchId);

    // Next moment anything can change.
    let next = Infinity;
    for (const e of ends.values()) next = Math.min(next, e);
    for (const w of wakes) if (w > t) next = Math.min(next, w);
    if (next === Infinity) break; // nothing on court, nothing to wait for: done (or stuck)
    for (const id of courtWaits) waitMs.set(id, (waitMs.get(id) ?? 0) + (next - t));
    t = next;

    // Finish every match ending now: the better seed wins.
    const finished = [...ends].filter(([, e]) => e <= t).map(([id]) => id);
    if (!finished.length) continue;
    const r = new Resolver(s);
    const results = { ...s.results };
    const finishedAt = { ...s.finishedAt };
    const assignments = { ...s.assignments };
    for (const id of finished) {
      ends.delete(id);
      delete assignments[id];
      const v = r.view(id);
      const a = v.teamA as Id;
      const b = v.teamB as Id;
      if (!s.teams[a] || !s.teams[b]) continue;
      results[id] = { matchId: id, games: fakeGames(s.matches[id].rules, s.teams[a].seed <= s.teams[b].seed), teamA: a, teamB: b, status: "final", submittedBy: "simulator", submittedAt: t };
      finishedAt[id] = t;
      if (restMs > 0) wakes.push(t + restMs);
    }
    s = { ...s, results, finishedAt, assignments };
  }

  // ---- Summarize ----
  const r = new Resolver(s);
  const end = slots.length ? Math.max(...slots.map((x) => x.end)) : null;
  const events: EventProjection[] = s.events.map((e) => {
    const views = r.eventMatches(e.id).filter((v) => v.status !== "bye" && v.status !== "skipped");
    const mine = slots.filter((x) => x.eventId === e.id);
    const left = views.filter((v) => !DONE.has(v.status));
    let stuck: string | null = null;
    if (left.length) {
      const reason = left.map((v) => lastHeld.get(v.def.id)).find(Boolean);
      stuck = reason ?? eventHold(s, e.id, t) ?? (truncated ? "Runs past the simulation limit" : "Can't be scheduled with these settings");
    }
    return {
      eventId: e.id,
      name: e.name,
      matches: views.length,
      played: views.filter((v) => playedAtStart.has(v.def.id)).length,
      firstStart: mine.filter((x) => !x.live).reduce<number | null>((m, x) => (m === null || x.start < m ? x.start : m), null),
      finish: stuck ? null : mine.length ? Math.max(...mine.map((x) => x.end)) : null,
      stuck,
      longestWaitMinutes: Math.round(Math.max(0, ...views.map((v) => waitMs.get(v.def.id) ?? 0)) / MIN),
      courtIds: s.courts.filter((c) => mine.some((x) => x.courtId === c.id)).map((c) => c.id),
    };
  });

  const courts: CourtProjection[] = s.courts.map((c) => {
    const mine = slots.filter((x) => x.courtId === c.id);
    return { courtId: c.id, name: c.name, open: c.available, hypothetical: c.id.startsWith("sim-"), slots: mine, busyMinutes: Math.round(mine.reduce((n, x) => n + (x.end - Math.max(x.start, start)), 0) / MIN) };
  });
  // Walk the matches in order, counting brackets on court together and the time there is any play.
  let on: CourtSlot[] = [];
  let mostBrackets = 0;
  let playMs = 0;
  let until = start;
  for (const x of [...slots].sort((a, b) => a.start - b.start)) {
    on = [...on.filter((y) => y.end > x.start), x];
    mostBrackets = Math.max(mostBrackets, new Set(on.map((y) => y.eventId)).size);
    playMs += Math.max(0, x.end - Math.max(until, x.start));
    until = Math.max(until, x.end);
  }
  const open = courts.filter((c) => c.open);
  const utilization = playMs > 0 && open.length ? open.reduce((n, c) => n + c.busyMinutes, 0) / ((playMs / MIN) * open.length) : 0;
  return { start, end, events, courts, playMinutes: Math.round(playMs / MIN), utilization: Math.min(1, utilization), mostBrackets, truncated };
}

/** A plausible final score: games to `pointsToWin`, the winner 4 points clear. */
function fakeGames(rules: ScoringRules, aWins: boolean): GameScore[] {
  const lose = Math.max(0, rules.pointsToWin - 4);
  const g: GameScore = aWins ? [rules.pointsToWin, lose] : [lose, rules.pointsToWin];
  return Array.from({ length: rules.gamesToWin }, () => [...g] as GameScore);
}
