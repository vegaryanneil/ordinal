import { Resolver } from "./resolve";
import { busyPlayers, eventHold, playersOf } from "./scheduler";
import { playDayStart } from "../shared/dates";
import { timeZoneOf } from "../shared/timezones";
import type { Id, TournamentState } from "./types";

// Check-in: the desk marks players present. With "require check-in" on, the
// dispatcher skips matches until everyone in them has checked in, so courts
// go to teams that are actually here.

export const DEFAULT_NO_SHOW_MINUTES = 10;

export const noShowMinutes = (s: TournamentState) => s.settings.noShowMinutes ?? DEFAULT_NO_SHOW_MINUTES;

/** Players in this match who haven't checked in (empty when check-in isn't required). */
export function missingCheckIns(s: TournamentState, playerIds: Id[]): Id[] {
  if (!s.settings.requireCheckIn) return [];
  return playerIds.filter((p) => s.players[p] && !s.players[p].checkedInAt);
}

/** "Ann Lee hasn't checked in" / "Ann Lee and Ben Ito haven't checked in" / "... and 2 others ..." */
export function checkInReason(s: TournamentState, missing: Id[]): string {
  const names = missing.map((p) => s.players[p]?.name ?? "A player");
  const list = names.length <= 2 ? names.join(" and ") : `${names[0]} and ${names.length - 1} others`;
  return `${list} ${names.length === 1 ? "hasn't" : "haven't"} checked in`;
}

export interface CheckInWait {
  matchId: Id;
  /** Players holding the match up. */
  playerIds: Id[];
}

/**
 * Ready matches held up only by check-in: their bracket has started, isn't
 * paused, and nobody in them is on a court right now (that match would wait
 * anyway, and that player is clearly here). These are the ones to chase.
 * A bracket carried over from an earlier day waits until the desk has checked
 * someone in, so nobody is chased in the middle of the night.
 */
export function checkInWaits(s: TournamentState, now: number): CheckInWait[] {
  if (!s.settings.requireCheckIn) return [];
  const r = new Resolver(s);
  const busy = busyPlayers(s, r);
  const from = playDayStart(now, timeZoneOf(s));
  const deskOpen = Object.values(s.players).some((p) => p.checkedInAt && p.checkedInAt >= from);
  const playedBefore = new Set(Object.entries(s.finishedAt).flatMap(([id, at]) => (at < from && s.matches[id] ? [s.matches[id].eventId] : [])));
  const carriedOver = (eventId: Id) => playedBefore.has(eventId) || (s.events.find((e) => e.id === eventId)?.callFrom ?? from) < from;
  const out: CheckInWait[] = [];
  for (const v of r.allMatches()) {
    if (v.status !== "ready" || eventHold(s, v.def.eventId, now)) continue;
    if (!deskOpen && carriedOver(v.def.eventId)) continue;
    const players = playersOf(s, v);
    if (players.some((p) => busy.has(p))) continue;
    const missing = missingCheckIns(s, players);
    if (missing.length) out.push({ matchId: v.def.id, playerIds: missing });
  }
  return out;
}

/** Check-ins last for one day of play: drops the ones from earlier days. */
export function dropOldCheckIns(s: TournamentState, now: number): TournamentState {
  const checked = Object.values(s.players).filter((p) => p.checkedInAt);
  if (!checked.length) return s;
  const from = playDayStart(now, timeZoneOf(s));
  const old = checked.filter((p) => p.checkedInAt! < from).map((p) => p.id);
  return old.length ? setCheckedIn(s, old, false, now) : s;
}

/** Marks players checked in (or not). Unknown ids are ignored. */
export function setCheckedIn(s: TournamentState, playerIds: Id[], checkedIn: boolean, now: number): TournamentState {
  const players = { ...s.players };
  let changed = false;
  for (const id of playerIds) {
    const p = players[id];
    if (!p || !!p.checkedInAt === checkedIn) continue;
    const next = { ...p };
    if (checkedIn) next.checkedInAt = now;
    else delete next.checkedInAt;
    players[id] = next;
    changed = true;
  }
  return changed ? { ...s, players } : s;
}

/** Clears every check-in. */
export function resetCheckIns(s: TournamentState): TournamentState {
  return setCheckedIn(s, Object.keys(s.players), false, 0);
}
