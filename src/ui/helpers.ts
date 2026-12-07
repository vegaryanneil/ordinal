import type { Resolver } from "../engine/resolve";
import { BYE, type Id, type MatchView, type TournamentState } from "../engine/types";

export type EventStatus = "upcoming" | "live" | "done";

const PLAYABLE = (v: MatchView) => v.status !== "bye" && v.status !== "skipped";

export function eventProgress(r: Resolver, eventId: Id) {
  const ms = r.eventMatches(eventId).filter(PLAYABLE);
  const done = ms.filter((v) => v.status === "final").length;
  const onCourt = ms.filter((v) => v.status === "called").length;
  const total = ms.length;
  const status: EventStatus = done === total && total > 0 ? "done" : done > 0 || onCourt > 0 ? "live" : "upcoming";
  return { total, done, onCourt, status };
}

export function teamsOfPlayer(s: TournamentState, playerId: Id) {
  return Object.values(s.teams).filter((t) => t.playerIds.includes(playerId));
}

export function playerMatches(s: TournamentState, r: Resolver, playerId: Id): MatchView[] {
  const teamIds = new Set(teamsOfPlayer(s, playerId).map((t) => t.id));
  return r
    .allMatches()
    .filter((v) => (v.teamA && teamIds.has(v.teamA)) || (v.teamB && teamIds.has(v.teamB)))
    .filter((v) => v.status !== "bye");
}

const ORDER: Record<string, number> = { called: 0, ready: 1, awaiting_confirm: 2, disputed: 2, conflict: 2, waiting: 3, final: 4 };

/** Live/next first, then finished (most recent first). */
export function sortForPlayer(ms: MatchView[]): MatchView[] {
  return [...ms].sort(
    (a, b) =>
      (ORDER[a.status] ?? 5) - (ORDER[b.status] ?? 5) ||
      (a.status === "final" ? (b.result?.submittedAt ?? 0) - (a.result?.submittedAt ?? 0) : a.def.number - b.def.number),
  );
}

/** Is a player still alive in an event? (has an unfinished match or is waiting on a slot) */
export function playerEventState(s: TournamentState, r: Resolver, playerId: Id, eventId: Id) {
  const team = teamsOfPlayer(s, playerId).find((t) => t.eventId === eventId);
  if (!team) return null;
  const medal = r.placements(eventId).find((p) => p.teamId === team.id);
  const ms = r.eventMatches(eventId);
  const theirs = ms.filter((v) => v.teamA === team.id || v.teamB === team.id);
  const pending = theirs.find((v) => ["called", "ready", "awaiting_confirm", "disputed", "conflict"].includes(v.status));
  const eventDone = ms.filter(PLAYABLE).every((v) => v.status === "final");
  // Could still appear in a slot that isn't resolved yet (e.g. "Winner of #5" where they're playing #5)
  const lost = theirs.filter((v) => v.status === "final" && v.loser === team.id).length;
  return { team, medal, pending, eventDone, lost, played: theirs.filter((v) => v.status === "final").length };
}

export function isRealTeam(t: unknown): t is Id {
  return typeof t === "string" && t !== BYE;
}

export function maxWinnersRound(ms: MatchView[], stageId: Id) {
  return Math.max(0, ...ms.filter((v) => v.def.stageId === stageId && v.def.bracket === "W").map((v) => v.def.round));
}
