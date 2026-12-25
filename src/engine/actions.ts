import { Resolver } from "./resolve";
import { validateMatch } from "./scoring";
import { BYE, type GameScore, type Id, type TournamentState } from "./types";

// State transitions. Each returns a new state (never mutates) or an error.

export type Actor = { role: "director"; name: string } | { role: "player"; playerId: Id; name: string };

export type ActionResult = { ok: true; state: TournamentState } | { ok: false; error: string };

const fail = (error: string): ActionResult => ({ ok: false, error });

function sideOf(s: TournamentState, teamId: Id | undefined, playerId: Id): boolean {
  return !!teamId && teamId !== BYE && !!s.teams[teamId]?.playerIds.includes(playerId);
}

export function canScore(s: TournamentState, matchId: Id, actor: Actor): boolean {
  if (actor.role === "director") return true;
  const v = new Resolver(s).view(matchId);
  return sideOf(s, v.teamA as Id, actor.playerId) || sideOf(s, v.teamB as Id, actor.playerId);
}

/**
 * Submit a score. A director's score is final immediately (and may correct an
 * earlier final score). A player's score waits for the other team to confirm.
 */
export function submitScore(s: TournamentState, matchId: Id, games: GameScore[], actor: Actor, now: number): ActionResult {
  const def = s.matches[matchId];
  if (!def) return fail("Match not found.");
  const v = new Resolver(s).view(matchId);
  if (!v.teamA || !v.teamB || v.teamA === BYE || v.teamB === BYE) return fail("Both teams must be known before a score can be entered.");
  if (actor.role === "player") {
    if (!canScore(s, matchId, actor)) return fail("Only players in this match (or a director) can enter its score.");
    if (v.status === "final") return fail("This match is final. Ask a director to correct it.");
  }
  const err = validateMatch(games, def.rules);
  if (err) return fail(err);

  const assignments = { ...s.assignments };
  delete assignments[matchId]; // court frees up as soon as a score is in
  return {
    ok: true,
    state: {
      ...s,
      assignments,
      results: {
        ...s.results,
        [matchId]: {
          matchId,
          games,
          teamA: v.teamA,
          teamB: v.teamB,
          status: actor.role === "director" ? "final" : "awaiting_confirm",
          submittedBy: actor.role === "director" ? `Director (${actor.name})` : actor.name,
          submittedByPlayerId: actor.role === "player" ? actor.playerId : undefined,
          submittedAt: now,
          confirmedBy: actor.role === "director" ? `Director (${actor.name})` : undefined,
        },
      },
      finishedAt: { ...s.finishedAt, [matchId]: s.finishedAt[matchId] ?? now },
    },
  };
}

function submitterTeam(s: TournamentState, matchId: Id): Id | undefined {
  const r = s.results[matchId];
  if (!r) return undefined;
  const pid = r.submittedByPlayerId;
  if (!pid) return undefined;
  if (s.teams[r.teamA]?.playerIds.includes(pid)) return r.teamA;
  if (s.teams[r.teamB]?.playerIds.includes(pid)) return r.teamB;
  return undefined;
}

/** The opposing team (or a director) confirms a player-submitted score. */
export function confirmScore(s: TournamentState, matchId: Id, actor: Actor): ActionResult {
  const r = s.results[matchId];
  if (!r || r.status === "final") return fail("Nothing to confirm.");
  if (actor.role === "player") {
    const own = submitterTeam(s, matchId);
    const other = own === r.teamA ? r.teamB : r.teamA;
    if (!s.teams[other]?.playerIds.includes(actor.playerId)) return fail("Only the other team or a director can confirm this score.");
  }
  return { ok: true, state: { ...s, results: { ...s.results, [matchId]: { ...r, status: "final", confirmedBy: actor.name } } } };
}

export function disputeScore(s: TournamentState, matchId: Id, actor: Actor, note: string): ActionResult {
  const r = s.results[matchId];
  if (!r || r.status === "final") return fail("Only unconfirmed scores can be disputed.");
  if (actor.role === "player" && !canScore(s, matchId, actor)) return fail("Only players in this match can dispute its score.");
  return {
    ok: true,
    state: { ...s, results: { ...s.results, [matchId]: { ...r, status: "disputed", note: note || `Disputed by ${actor.name}` } } },
  };
}

/** Director only: remove a recorded score (e.g. to clear a conflict). */
export function clearResult(s: TournamentState, matchId: Id): TournamentState {
  const results = { ...s.results };
  delete results[matchId];
  const finishedAt = { ...s.finishedAt };
  delete finishedAt[matchId];
  return { ...s, results, finishedAt };
}

/** Auto-confirm player scores that nobody disputed within the window. */
export function autoConfirm(s: TournamentState, now: number): TournamentState {
  const windowMs = s.settings.autoConfirmMinutes * 60_000;
  let changed = false;
  const results = { ...s.results };
  for (const r of Object.values(results)) {
    if (r.status === "awaiting_confirm" && now - r.submittedAt >= windowMs) {
      results[r.matchId] = { ...r, status: "final", confirmedBy: "Auto-confirmed" };
      changed = true;
    }
  }
  return changed ? { ...s, results } : s;
}

export function assignCourt(s: TournamentState, matchId: Id, courtId: Id, now: number): ActionResult {
  const v = new Resolver(s).view(matchId);
  if (v.status !== "ready" && v.status !== "called") return fail("Only matches with both teams known can go on a court.");
  const taken = Object.values(s.assignments).find((a) => a.courtId === courtId && a.matchId !== matchId);
  if (taken) return fail(`That court already has #${s.matches[taken.matchId].number}.`);
  return { ok: true, state: { ...s, assignments: { ...s.assignments, [matchId]: { matchId, courtId, calledAt: now } } } };
}

export function unassignCourt(s: TournamentState, matchId: Id): TournamentState {
  const assignments = { ...s.assignments };
  delete assignments[matchId];
  return { ...s, assignments };
}

export function setCourtAvailable(s: TournamentState, courtId: Id, available: boolean): TournamentState {
  let assignments = s.assignments;
  if (!available) {
    assignments = Object.fromEntries(Object.entries(s.assignments).filter(([, a]) => a.courtId !== courtId));
  }
  return { ...s, assignments, courts: s.courts.map((c) => (c.id === courtId ? { ...c, available } : c)) };
}

/** Change when (start time, pause) and where (court block) an event's matches may be called to courts. */
export function setEventSchedule(
  s: TournamentState,
  eventId: Id,
  change: { callFrom?: number | null; startsAt?: string; paused?: boolean; courtIds?: Id[] | null },
): { ok: true; state: TournamentState } | { ok: false; error: string } {
  const i = s.events.findIndex((e) => e.id === eventId);
  if (i < 0) return { ok: false, error: "Bracket not found." };
  const e = { ...s.events[i] };
  if (change.callFrom !== undefined) {
    if (change.callFrom === null) delete e.callFrom;
    else e.callFrom = change.callFrom;
  }
  if (change.startsAt !== undefined) e.startsAt = change.startsAt;
  if (change.paused !== undefined) {
    if (change.paused) e.paused = true;
    else delete e.paused;
  }
  if (change.courtIds !== undefined) {
    const wanted = new Set(change.courtIds ?? []);
    for (const id of wanted) if (!s.courts.some((c) => c.id === id)) return { ok: false, error: "Court not found." };
    // Every court = no block.
    const ids = s.courts.filter((c) => wanted.has(c.id)).map((c) => c.id);
    if (ids.length && ids.length < s.courts.length) e.courtIds = ids;
    else delete e.courtIds;
  }
  const events = [...s.events];
  events[i] = e;
  return { ok: true, state: { ...s, events } };
}
