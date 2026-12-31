import { shareCourts } from "./bracketCourts";
import { timeZoneOf } from "../shared/timezones";
import { checkInReason, missingCheckIns } from "./checkin";
import { Resolver } from "./resolve";
import type { CourtAssignment, Id, MatchView, TournamentState } from "./types";

// Court dispatcher. Whenever courts are free it picks the best ready matches:
//  - earlier rounds first, so every bracket keeps moving (round-first also
//    interleaves events instead of letting one event hog every court)
//  - never a player who is already on a court
//  - never a player who hasn't had their minimum rest
// The director can always override by assigning or freeing courts by hand.

export interface HeldMatch {
  matchId: Id;
  reason: string;
}

export interface DispatchResult {
  state: TournamentState;
  assigned: CourtAssignment[];
  held: HeldMatch[];
}

export function playersOf(s: TournamentState, v: MatchView): Id[] {
  const out: Id[] = [];
  for (const t of [v.teamA, v.teamB]) if (t && s.teams[t]) out.push(...s.teams[t].playerIds);
  return out;
}

export function busyPlayers(s: TournamentState, r: Resolver): Map<Id, Id> {
  const busy = new Map<Id, Id>(); // playerId -> matchId
  for (const matchId of Object.keys(s.assignments)) {
    const v = r.view(matchId);
    for (const p of playersOf(s, v)) busy.set(p, matchId);
  }
  return busy;
}

/** Most recent time each player finished a match. */
export function lastFinished(s: TournamentState, r: Resolver): Map<Id, number> {
  const last = new Map<Id, number>();
  for (const [matchId, t] of Object.entries(s.finishedAt)) {
    if (!s.matches[matchId]) continue;
    for (const p of playersOf(s, r.view(matchId))) last.set(p, Math.max(last.get(p) ?? 0, t));
  }
  return last;
}

/** Formats a courts-open time like "Sun, Dec 7, 11:00 AM". */
export function formatCallFrom(ms: number, timeZone: string): string {
  return new Date(ms).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });
}

/** Short label for a start time, like "Sun 11:00 AM". */
export function startLabel(ms: number, timeZone: string): string {
  return new Date(ms).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone }).replace(",", "");
}

/** Why an event's matches can't be called automatically right now, or null if they can. */
export function eventHold(s: TournamentState, eventId: Id, now: number): string | null {
  const e = s.events.find((x) => x.id === eventId);
  if (!e) return null;
  if (e.paused) return `${e.name} is paused by the director`;
  if (e.callFrom && now < e.callFrom) return `${e.name} starts ${formatCallFrom(e.callFrom, timeZoneOf(s))}`;
  return null;
}

export function freeCourts(s: TournamentState) {
  const used = new Set(Object.values(s.assignments).map((a) => a.courtId));
  return s.courts.filter((c) => c.available && !used.has(c.id));
}

/**
 * The courts an event plays on, in court order; null = any court. Courts the director set come first, then the ones
 * it has right now with "courts per bracket" on. Courts that no longer exist are ignored.
 */
export function eventCourtIds(s: TournamentState, eventId: Id): Id[] | null {
  const set = s.events.find((e) => e.id === eventId)?.courtIds;
  return courtsInOrder(s, set?.length ? set : s.settings.courtsPerBracket && s.settings.autoDispatch ? s.bracketCourts?.[eventId] : null);
}

function courtsInOrder(s: TournamentState, ids: Id[] | null | undefined): Id[] | null {
  if (!ids?.length) return null;
  const set = new Set(ids);
  const out = s.courts.filter((c) => set.has(c.id)).map((c) => c.id);
  return out.length ? out : null;
}

/** May this event's matches be called to this court automatically? */
export function courtAllowed(s: TournamentState, eventId: Id, courtId: Id): boolean {
  const ids = eventCourtIds(s, eventId);
  return !ids || ids.includes(courtId);
}

/**
 * "Courts 1–4", "Courts 1–3, 6", "Court 5": a block of courts in plain words.
 * Runs of neighbouring courts are joined with a dash.
 */
export function courtBlockLabel(s: TournamentState, courtIds: Id[] | null | undefined): string {
  if (!courtIds?.length) return "Any court";
  const set = new Set(courtIds);
  const idx = s.courts.map((c, i) => (set.has(c.id) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return "Any court";
  const short = (i: number) => s.courts[i].name.replace(/^Court\s+/i, "");
  const numbered = idx.every((i) => /^Court\s+\S+$/i.test(s.courts[i].name));
  const runs: string[] = [];
  for (let k = 0; k < idx.length; k++) {
    let j = k;
    while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++;
    const a = numbered ? short(idx[k]) : s.courts[idx[k]].name;
    const b = numbered ? short(idx[j]) : s.courts[idx[j]].name;
    runs.push(j > k ? `${a}${j > k + 1 ? "–" : ", "}${b}` : a);
    k = j;
  }
  return numbered ? `${idx.length === 1 ? "Court" : "Courts"} ${runs.join(", ")}` : runs.join(", ");
}

export function priorityOrder(s: TournamentState, ready: MatchView[]): MatchView[] {
  const eventIndex = new Map(s.events.map((e, i) => [e.id, i]));
  const stageOrder = (v: MatchView) => s.stages[v.def.stageId]?.order ?? 0;
  const bracketRank = { POOL: 0, W: 0, L: 1, "3RD": 2, GF: 3, GF2: 4 } as const;
  return [...ready].sort(
    (x, y) =>
      stageOrder(x) - stageOrder(y) ||
      x.def.round - y.def.round ||
      bracketRank[x.def.bracket] - bracketRank[y.def.bracket] ||
      (eventIndex.get(x.def.eventId) ?? 0) - (eventIndex.get(y.def.eventId) ?? 0) ||
      x.def.number - y.def.number,
  );
}

export function dispatch(s: TournamentState, now: number): DispatchResult {
  const r = new Resolver(s);
  const courts = freeCourts(s);
  const busy = busyPlayers(s, r);
  const last = lastFinished(s, r);
  const restMs = s.settings.restMinutes * 60_000;
  const ready = priorityOrder(
    s,
    r.allMatches().filter((v) => v.status === "ready"),
  );

  const assignments = { ...s.assignments };
  const assigned: CourtAssignment[] = [];
  const held: HeldMatch[] = [];
  const claimed = new Set<Id>(busy.keys());

  const holds = new Map(s.events.map((e) => [e.id, eventHold(s, e.id, now)]));
  // Courts per bracket: who has which courts now that some may have been freed. Null = any court will do.
  const shares = shareCourts(s, r, (id) => !!holds.get(id), busy);
  const courtsOf = (id: Id) => courtsInOrder(s, s.events.find((e) => e.id === id)?.courtIds) ?? shares?.[id] ?? null;
  // How many events (with matches waiting) are blocked to each court.
  const blockDemand = new Map<Id, number>();
  for (const e of s.events) {
    const ids = courtsOf(e.id);
    if (ids && ready.some((v) => v.def.eventId === e.id)) for (const id of ids) blockDemand.set(id, (blockDemand.get(id) ?? 0) + 1);
  }

  for (const v of ready) {
    const gate = holds.get(v.def.eventId);
    if (gate) {
      held.push({ matchId: v.def.id, reason: gate });
      continue;
    }
    const players = playersOf(s, v);
    const onCourt = players.find((p) => claimed.has(p));
    if (onCourt) {
      const where = busy.get(onCourt);
      held.push({
        matchId: v.def.id,
        reason: `${s.players[onCourt]?.name ?? "A player"} is ${where ? `playing #${s.matches[where].number} in another event` : "already being called"}`,
      });
      continue;
    }
    // Someone on a court right now is clearly here, so only the others need to check in.
    const missing = missingCheckIns(s, players.filter((p) => !busy.has(p)));
    if (missing.length) {
      // Skip it: the court goes to the next match whose players are here.
      held.push({ matchId: v.def.id, reason: checkInReason(s, missing) });
      continue;
    }
    const resting = players.find((p) => last.has(p) && now - last.get(p)! < restMs);
    if (resting) {
      const mins = Math.ceil((restMs - (now - last.get(resting)!)) / 60_000);
      held.push({ matchId: v.def.id, reason: `${s.players[resting]?.name ?? "A player"} is resting (${mins} min left)` });
      continue;
    }
    const allowed = courtsOf(v.def.eventId);
    if (shares && !allowed) {
      held.push({ matchId: v.def.id, reason: "Waiting for another bracket to free a court" });
      continue;
    }
    // Unblocked events take the courts fewest blocks need, leaving blocked courts for their events.
    const pick = allowed
      ? courts.findIndex((c) => allowed.includes(c.id))
      : courts.reduce((best, c, i) => (best < 0 || (blockDemand.get(c.id) ?? 0) < (blockDemand.get(courts[best].id) ?? 0) ? i : best), -1);
    if (pick < 0) {
      const e = s.events.find((x) => x.id === v.def.eventId);
      const label = courtBlockLabel(s, allowed);
      held.push({
        matchId: v.def.id,
        reason: !courts.length
          ? "Waiting for a free court"
          : allowed && allowed.every((id) => !s.courts.find((c) => c.id === id)?.available)
            ? `${e?.name ?? "This bracket"} uses ${label}, and none of them are open`
            : `Waiting for one of ${e?.name ?? "this bracket"}'s courts (${label})`,
      });
      continue;
    }
    const [court] = courts.splice(pick, 1);
    const a: CourtAssignment = { matchId: v.def.id, courtId: court.id, calledAt: now };
    assignments[v.def.id] = a;
    assigned.push(a);
    players.forEach((p) => claimed.add(p));
  }

  const moved = !!shares && JSON.stringify(shares) !== JSON.stringify(s.bracketCourts ?? {});
  return { state: assigned.length || moved ? { ...s, assignments, ...(moved ? { bracketCourts: shares } : {}) } : s, assigned, held };
}

/** Rough forecast: minutes until a ready match is likely to start, given average match length. */
export function estimateWaits(s: TournamentState, avgMatchMinutes: number, now: number): Map<Id, number> {
  const r = new Resolver(s);
  const out = new Map<Id, number>();
  // When each open court is next free.
  const freeAt = new Map(
    s.courts
      .filter((c) => c.available)
      .map((c) => {
        const a = Object.values(s.assignments).find((x) => x.courtId === c.id);
        return [c.id, a ? Math.max(now, a.calledAt + avgMatchMinutes * 60_000) : now] as const;
      }),
  );
  if (!freeAt.size) return out;
  // Held events (scheduled later or paused) get no estimate; the UI shows their start time instead.
  const ready = priorityOrder(
    s,
    r.allMatches().filter((v) => v.status === "ready" && !eventHold(s, v.def.eventId, now)),
  );
  const perBracket = !!s.settings.courtsPerBracket && s.settings.autoDispatch;
  for (const v of ready) {
    // Still in line for courts of its own: nobody can say yet.
    if (perBracket && !eventCourtIds(s, v.def.eventId)) continue;
    // Earliest court this match may use (its event's block, if it has one).
    let best: Id | null = null;
    for (const [id, t] of freeAt) if (courtAllowed(s, v.def.eventId, id) && (best === null || t < freeAt.get(best)!)) best = id;
    if (best === null) continue; // none of its courts are open: no estimate
    const t = freeAt.get(best)!;
    out.set(v.def.id, Math.max(0, Math.round((t - now) / 60_000)));
    freeAt.set(best, t + avgMatchMinutes * 60_000);
  }
  return out;
}
