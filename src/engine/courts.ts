import { Resolver } from "./resolve";
import { busyPlayers, courtAllowed, courtBlockLabel, eventCourtIds, playersOf } from "./scheduler";
import type { Id, TournamentState } from "./types";

// Moving matches around the court board by hand (drag and drop).

export type PlaceResult = { ok: true; state: TournamentState; message: string } | { ok: false; error: string };

/**
 * Puts a match on a court, whatever is there:
 * - free court: the match goes there (moving it if it was already on a court)
 * - court with another match, and the moved match came from a court: the two swap
 * - court with another match, and the moved match came from the queue: the other
 *   match goes back to the queue
 * A match already being played keeps its "called at" time when it moves.
 */
export function placeOnCourt(s: TournamentState, matchId: Id, courtId: Id, now: number): PlaceResult {
  const court = s.courts.find((c) => c.id === courtId);
  if (!court) return { ok: false, error: "Court not found." };
  if (!court.available) return { ok: false, error: `${court.name} is closed. Open it first.` };
  const r = new Resolver(s);
  const v = r.view(matchId);
  if (v.status !== "ready" && v.status !== "called") return { ok: false, error: "Only matches with both teams known and no score yet can go on a court." };

  const mine = s.assignments[matchId];
  if (mine?.courtId === courtId) return { ok: true, state: s, message: "Already there" };
  const occupant = Object.values(s.assignments).find((a) => a.courtId === courtId);
  const label = (id: Id) => `#${s.matches[id].number}`;

  // A player can't be on two courts at once (the match being swapped or bumped doesn't count).
  const busy = busyPlayers(s, r);
  const clash = playersOf(s, v).find((p) => {
    const where = busy.get(p);
    return where && where !== matchId && where !== occupant?.matchId;
  });
  if (clash) {
    const where = busy.get(clash)!;
    const on = s.courts.find((c) => c.id === s.assignments[where]?.courtId)?.name ?? "another court";
    return { ok: false, error: `${s.players[clash]?.name ?? "A player"} is already playing ${label(where)} on ${on}.` };
  }

  const assignments = { ...s.assignments };
  assignments[matchId] = { matchId, courtId, calledAt: mine?.calledAt ?? now };
  let message = `${label(matchId)} → ${court.name}`;
  if (occupant) {
    if (mine) {
      assignments[occupant.matchId] = { ...occupant, courtId: mine.courtId };
      const from = s.courts.find((c) => c.id === mine.courtId)?.name ?? "its court";
      message = `Swapped ${label(matchId)} and ${label(occupant.matchId)} (${label(occupant.matchId)} → ${from})`;
    } else {
      delete assignments[occupant.matchId];
      message += `; ${label(occupant.matchId)} back to the queue`;
    }
  }
  // Directors can put a match anywhere; just say when that's outside its bracket's courts.
  if (!courtAllowed(s, v.def.eventId, courtId)) {
    const e = s.events.find((x) => x.id === v.def.eventId);
    message += ` (outside ${e?.name ?? "its bracket"}'s ${courtBlockLabel(s, eventCourtIds(s, v.def.eventId))})`;
  }
  return { ok: true, state: { ...s, assignments }, message };
}
