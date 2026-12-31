import { missingCheckIns } from "./checkin";
import type { Resolver } from "./resolve";
import type { Id, MatchView, TournamentState } from "./types";

// Courts per bracket. With it on, each bracket plays on a few courts of its own
// (say 1–3) until it finishes. As teams are knocked out it needs fewer courts, and
// each one it gives up goes to a running bracket that is short, then to the next
// bracket in line. Brackets start in order of start time, then their order in the list.

const LEFT = new Set(["waiting", "ready", "called"]);

/** The most matches a bracket could still have on court at once, going by the matches it has left. */
export function courtsNeeded(left: MatchView[]): number {
  const byId = new Map(left.map((v) => [v.def.id, v]));
  const pools = new Set(left.flatMap((v) => v.def.poolId ?? []));
  const wave = new Map<Id, number>(); // how many rounds must finish before this match can start
  const waveOf = (v: MatchView): number => {
    const known = wave.get(v.def.id);
    if (known !== undefined) return known;
    let w = 0;
    for (const src of [v.def.a, v.def.b]) {
      if (src.kind === "winner" || src.kind === "loser") {
        const from = byId.get(src.matchId);
        if (from) w = Math.max(w, waveOf(from) + 1);
      } else if (src.kind === "poolRank" && pools.has(src.poolId)) w = Math.max(w, 1);
    }
    wave.set(v.def.id, w);
    return w;
  };
  const width = new Map<number, number>();
  const poolTeams = new Map<Id, { teams: Set<unknown>; matches: number }>();
  for (const v of left) {
    if (v.def.poolId) {
      // Everyone in a pool plays everyone, so the teams set the limit, not the matches.
      const p = poolTeams.get(v.def.poolId) ?? { teams: new Set(), matches: 0 };
      p.teams.add(v.teamA).add(v.teamB);
      p.matches++;
      poolTeams.set(v.def.poolId, p);
    } else width.set(waveOf(v), (width.get(waveOf(v)) ?? 0) + 1);
  }
  let inPools = 0;
  for (const p of poolTeams.values()) inPools += Math.min(p.matches, Math.floor(p.teams.size / 2));
  return Math.max(inPools, 0, ...width.values());
}

/** `count` courts out of the free ones: beside the bracket's own courts, or side by side if it has none yet. */
function pickCourts(free: number[], count: number, own: number[]): number[] {
  const near = (from: number[]) => [...free].sort((a, b) => Math.min(...from.map((i) => Math.abs(i - a))) - Math.min(...from.map((i) => Math.abs(i - b))) || a - b);
  if (own.length) return near(own).slice(0, count);
  const runs: number[][] = [];
  for (const i of free) {
    const last = runs.at(-1);
    if (last && last.at(-1) === i - 1) last.push(i);
    else runs.push([i]);
  }
  // The smallest gap it fits in, so bigger ones stay whole; if it fits in none, the biggest.
  const fits = runs.filter((r) => r.length >= count).sort((a, b) => a.length - b.length)[0];
  const run = fits ?? runs.sort((a, b) => b.length - a.length)[0];
  return run ? near([run[0]]).slice(0, count) : [];
}

/**
 * Which courts each bracket has now, or null when the setting is off. Brackets still waiting for a court aren't listed.
 * `held` says whether a bracket is paused or not open yet; `busy` has the players on court now.
 */
export function shareCourts(s: TournamentState, r: Resolver, held: (eventId: Id) => boolean, busy: { has(player: Id): boolean }): Record<Id, Id[]> | null {
  const most = s.settings.courtsPerBracket ?? 0;
  if (most < 1) return null;
  const at = new Map(s.courts.map((c, i) => [c.id, i]));
  const open = s.courts.flatMap((c, i) => (c.available ? [i] : []));
  const playingOn = new Map<Id, number[]>();
  const occupied = new Set<number>();
  for (const a of Object.values(s.assignments)) {
    const i = at.get(a.courtId);
    const eventId = s.matches[a.matchId]?.eventId;
    if (i === undefined || !eventId) continue;
    occupied.add(i);
    playingOn.set(eventId, [...(playingOn.get(eventId) ?? []), i]);
  }

  interface Share {
    id: Id;
    from: number;
    order: number;
    fixed: number[];
    had: number[];
    courts: number[];
  }
  const shares: Share[] = s.events.map((e, order) => ({
    id: e.id,
    from: e.callFrom ?? 0,
    order,
    fixed: (e.courtIds ?? []).flatMap((id) => at.get(id) ?? []),
    had: (s.bracketCourts?.[e.id] ?? []).flatMap((id) => at.get(id) ?? []).sort((x, y) => x - y),
    courts: [],
  }));
  const playersIn = (v: MatchView) => [v.teamA, v.teamB].flatMap((t) => (t && s.teams[t] ? s.teams[t].playerIds : []));
  /** Players about to be called by a bracket that was just handed courts. */
  const upNext = new Set<Id>();
  const callNext = (b: Share) => {
    const ready = r.eventMatches(b.id).filter((v) => v.status === "ready" && !playersIn(v).some((p) => busy.has(p)));
    const spare = b.courts.length - (playingOn.get(b.id)?.length ?? 0);
    for (const v of ready.slice(0, Math.max(0, spare))) for (const p of playersIn(v)) upNext.add(p);
  };
  /** Courts it can use now: 0 if it's over, not open yet, or nobody can play. Only worked out for brackets that matter, since big events have dozens. */
  const needs = new Map<Id, number>();
  const need = (b: Share): number => {
    let n = needs.get(b.id);
    if (n === undefined) needs.set(b.id, (n = held(b.id) ? 0 : Math.min(most, usable(b.id, !b.had.length))));
    return n;
  };
  const usable = (eventId: Id, starting: boolean): number => {
    const views = r.eventMatches(eventId);
    const left = views.filter((v) => LEFT.has(v.status));
    if (!left.length) return 0;
    // Nobody here yet, not started and everyone is still playing in another bracket, or stopped by a disputed score:
    // its courts go to someone who can play.
    if (!left.some((v) => v.status === "called")) {
      const ready = left.filter((v) => v.status === "ready");
      if (ready.length ? ready.every((v) => missingCheckIns(s, playersIn(v)).length > 0 || (starting && playersIn(v).some((p) => busy.has(p) || upNext.has(p)))) : !views.some((v) => v.status === "awaiting_confirm")) return 0;
    }
    return courtsNeeded(left);
  };

  const taken = new Set<number>();
  const keep = (b: Share, from: number[]) => {
    const mine = playingOn.get(b.id) ?? [];
    for (const i of new Set([...mine, ...from])) {
      if (taken.has(i) || !open.includes(i) || (!mine.includes(i) && b.courts.length >= need(b))) continue;
      b.courts.push(i);
      taken.add(i);
    }
  };
  // Brackets the director gave set courts come first, then brackets already playing keep theirs.
  for (const b of shares) if (b.fixed.length) keep(b, b.fixed);
  const shared = shares.filter((b) => !b.fixed.length);
  for (const b of shared) keep(b, b.had);
  for (const b of shares) if (b.courts.length) callNext(b);
  // Free courts: brackets already playing that are short, then the next in line.
  const line = [...shared].sort((x, y) => Number(!x.courts.length) - Number(!y.courts.length) || x.from - y.from || x.order - y.order);
  for (const b of line) {
    const free = open.filter((i) => !taken.has(i) && !occupied.has(i));
    if (!free.length) break;
    for (const i of pickCourts(free, Math.max(0, need(b) - b.courts.length), b.courts)) {
      b.courts.push(i);
      taken.add(i);
    }
    if (b.courts.length) callNext(b);
  }
  return Object.fromEntries(shared.filter((b) => b.courts.length).map((b) => [b.id, b.courts.sort((x, y) => x - y).map((i) => s.courts[i].id)]));
}
