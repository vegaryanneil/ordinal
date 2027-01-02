import { matchWinnerSide } from "./scoring";
import { BYE, type Id, type MatchDef, type MatchView, type Resolved, type SlotSource, type StandingRow, type TournamentState } from "./types";

// Advancement is derived, never stored. Given the match definitions and the
// recorded results, the Resolver works out who is in every slot. That makes
// corrections safe: change a score and everything downstream re-derives, and
// any later result that no longer matches its teams shows up as a "conflict".

export interface PoolStandings {
  rows: StandingRow[];
  complete: boolean;
  teamCount: number;
}

export interface Placement {
  place: 1 | 2 | 3;
  teamId: Id;
}

export class Resolver {
  private views = new Map<Id, MatchView>();
  private standingsCache = new Map<string, PoolStandings>();
  private matchesByPool = new Map<string, MatchDef[]>();
  private matchesByEvent = new Map<Id, MatchDef[]>();

  constructor(readonly s: TournamentState) {
    for (const m of Object.values(s.matches)) {
      if (m.poolId) {
        const k = `${m.stageId}|${m.poolId}`;
        if (!this.matchesByPool.has(k)) this.matchesByPool.set(k, []);
        this.matchesByPool.get(k)!.push(m);
      }
      if (!this.matchesByEvent.has(m.eventId)) this.matchesByEvent.set(m.eventId, []);
      this.matchesByEvent.get(m.eventId)!.push(m);
    }
    for (const list of this.matchesByEvent.values()) list.sort((x, y) => x.number - y.number);
  }

  eventMatches(eventId: Id): MatchView[] {
    return (this.matchesByEvent.get(eventId) ?? []).map((m) => this.view(m.id));
  }

  allMatches(): MatchView[] {
    return Object.keys(this.s.matches).map((id) => this.view(id));
  }

  source(src: SlotSource): Resolved {
    switch (src.kind) {
      case "team":
        return src.teamId;
      case "bye":
        return BYE;
      case "winner":
        return this.view(src.matchId).winner;
      case "loser":
        return this.view(src.matchId).loser;
      case "poolRank": {
        const st = this.standings(src.stageId, src.poolId);
        if (st.complete && src.rank > st.teamCount) return BYE;
        if (!st.complete) return undefined;
        return st.rows[src.rank - 1]?.teamId ?? BYE;
      }
    }
  }

  view(matchId: Id): MatchView {
    const cached = this.views.get(matchId);
    if (cached) return cached;
    const def = this.s.matches[matchId];
    const v = this.compute(def);
    this.views.set(matchId, v);
    return v;
  }

  private compute(def: MatchDef): MatchView {
    const base = { def, courtId: this.s.assignments[def.id]?.courtId, result: this.s.results[def.id] };

    if (def.onlyIfWinnerFromB) {
      const first = this.view(def.onlyIfWinnerFromB);
      if (first.status !== "final") return { ...base, teamA: undefined, teamB: undefined, status: "waiting", winner: undefined, loser: undefined };
      if (first.winner === first.teamA)
        return { ...base, teamA: undefined, teamB: undefined, status: "skipped", winner: undefined, loser: undefined };
    }

    const teamA = this.source(def.a);
    const teamB = this.source(def.b);

    if (teamA === BYE || teamB === BYE) {
      const other = teamA === BYE ? teamB : teamA;
      if (other === undefined) return { ...base, teamA, teamB, status: "waiting", winner: undefined, loser: undefined };
      return { ...base, teamA, teamB, status: "bye", winner: other, loser: BYE };
    }
    if (teamA === undefined || teamB === undefined) {
      return { ...base, teamA, teamB, status: "waiting", winner: undefined, loser: undefined };
    }

    const r = this.s.results[def.id];
    if (r) {
      if (r.teamA !== teamA || r.teamB !== teamB) {
        return { ...base, teamA, teamB, status: "conflict", winner: undefined, loser: undefined };
      }
      if (r.status === "final") {
        const side = matchWinnerSide(r.games);
        return { ...base, teamA, teamB, status: "final", winner: side === 0 ? teamA : teamB, loser: side === 0 ? teamB : teamA };
      }
      return { ...base, teamA, teamB, status: r.status, winner: undefined, loser: undefined };
    }
    if (this.s.assignments[def.id]) return { ...base, teamA, teamB, status: "called", winner: undefined, loser: undefined };
    return { ...base, teamA, teamB, status: "ready", winner: undefined, loser: undefined };
  }

  poolMatches(stageId: Id, poolId: Id): MatchView[] {
    return (this.matchesByPool.get(`${stageId}|${poolId}`) ?? []).map((m) => this.view(m.id));
  }

  standings(stageId: Id, poolId: Id): PoolStandings {
    const key = `${stageId}|${poolId}`;
    const cached = this.standingsCache.get(key);
    if (cached) return cached;
    const st = this.computeStandings(stageId, poolId);
    this.standingsCache.set(key, st);
    return st;
  }

  private computeStandings(stageId: Id, poolId: Id): PoolStandings {
    const pool = this.s.stages[stageId]?.pools?.find((p) => p.id === poolId);
    const entrants = (pool?.entrants ?? []).map((e) => this.source(e));
    const teamIds = entrants.filter((t): t is Id => t !== undefined && t !== BYE);
    const matches = this.poolMatches(stageId, poolId);
    const complete =
      entrants.every((e) => e !== undefined) && matches.every((m) => m.status === "final" || m.status === "bye" || m.status === "skipped");

    const rows = new Map<Id, StandingRow>();
    for (const t of teamIds)
      rows.set(t, { teamId: t, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, diff: 0, played: 0, rank: 0, why: "" });

    const finals = matches.filter((m) => m.status === "final" && m.result);
    for (const m of finals) {
      const a = rows.get(m.teamA as Id);
      const b = rows.get(m.teamB as Id);
      if (!a || !b) continue;
      const [pa, pb] = m.result!.games.reduce(([x, y], [g1, g2]) => [x + g1, y + g2], [0, 0]);
      a.pointsFor += pa;
      a.pointsAgainst += pb;
      b.pointsFor += pb;
      b.pointsAgainst += pa;
      a.played++;
      b.played++;
      if (m.winner === m.teamA) {
        a.wins++;
        b.losses++;
      } else {
        b.wins++;
        a.losses++;
      }
    }
    for (const r of rows.values()) r.diff = r.pointsFor - r.pointsAgainst;

    // Head-to-head among a tied group
    const h2h = (group: Set<Id>, t: Id) => {
      let wins = 0;
      let diff = 0;
      for (const m of finals) {
        const a = m.teamA as Id;
        const b = m.teamB as Id;
        if (!group.has(a) || !group.has(b) || (a !== t && b !== t)) continue;
        const [pa, pb] = m.result!.games.reduce(([x, y], [g1, g2]) => [x + g1, y + g2], [0, 0]);
        if (m.winner === t) wins++;
        diff += t === a ? pa - pb : pb - pa;
      }
      return { wins, diff };
    };

    const list = [...rows.values()];
    const byWins = new Map<number, Id[]>();
    for (const r of list) byWins.set(r.wins, [...(byWins.get(r.wins) ?? []), r.teamId]);

    type Key = { label: string; value: (t: Id) => number; signed?: boolean };
    const keysFor = (group: Set<Id>): Key[] => [
      { label: "wins", value: (t) => rows.get(t)!.wins },
      { label: "head-to-head wins among the tied teams", value: (t) => h2h(group, t).wins },
      { label: "point differential against the tied teams", value: (t) => h2h(group, t).diff, signed: true },
      { label: "overall point differential", value: (t) => rows.get(t)!.diff, signed: true },
      { label: "points scored", value: (t) => rows.get(t)!.pointsFor },
      { label: "seed", value: (t) => -(this.s.teams[t]?.seed ?? 99) },
    ];
    const show = (k: Key, t: Id) => (k.label === "seed" ? `seed ${-k.value(t)}` : k.signed ? signed(k.value(t)) : `${k.value(t)}`);

    const groupOf = (t: Id) => new Set(byWins.get(rows.get(t)!.wins));
    const compare = (x: Id, y: Id) => {
      const keys = keysFor(groupOf(x));
      for (const k of keys) {
        const d = k.value(y) - k.value(x);
        if (d !== 0) return d;
      }
      return 0;
    };
    const sorted = list.map((r) => r.teamId).sort(compare);

    sorted.forEach((t, i) => {
      const row = rows.get(t)!;
      row.rank = i + 1;
      const group = groupOf(t);
      if (row.played === 0) {
        row.why = "No matches played yet.";
        return;
      }
      if (group.size === 1) {
        row.why = `${row.wins}–${row.losses} record; no other team has ${row.wins} wins.`;
        return;
      }
      const keys = keysFor(group).slice(1);
      const neighbour = sorted[i + 1] && group.has(sorted[i + 1]) ? sorted[i + 1] : sorted[i - 1];
      const decider = keys.find((k) => k.value(t) !== k.value(neighbour));
      const ahead = sorted.indexOf(neighbour) > i;
      const otherName = this.s.teams[neighbour]?.name ?? "the next team";
      const plural = group.size > 2 ? "s" : "";
      row.why =
        `Tied on ${row.wins} wins with ${group.size - 1} other team${plural}. ` +
        (decider
          ? `${ahead ? "Ahead of" : "Behind"} ${otherName} on ${decider.label} (${show(decider, t)} vs ${show(decider, neighbour)}).`
          : `Level with ${otherName} on every tiebreaker.`);
    });

    return { rows: sorted.map((t) => rows.get(t)!), complete, teamCount: teamIds.length };
  }

  /** Medal placements once an event's final stage is decided. */
  placements(eventId: Id): Placement[] {
    const ev = this.s.events.find((e) => e.id === eventId);
    if (!ev) return [];
    const lastStage = this.s.stages[ev.stageIds[ev.stageIds.length - 1]];
    const ms = this.eventMatches(eventId).filter((m) => m.def.stageId === lastStage.id);
    const out: Placement[] = [];
    const push = (place: 1 | 2 | 3, t: Resolved) => {
      if (t && t !== BYE) out.push({ place, teamId: t });
    };

    if (lastStage.type === "rr") {
      const pool = lastStage.pools?.[0];
      if (!pool) return [];
      const st = this.standings(lastStage.id, pool.id);
      if (!st.complete) return [];
      st.rows.slice(0, 3).forEach((r, i) => push((i + 1) as 1 | 2 | 3, r.teamId));
      return out;
    }
    if (lastStage.type === "se") {
      const w = ms.filter((m) => m.def.bracket === "W");
      const maxRound = Math.max(...w.map((m) => m.def.round));
      const final = w.find((m) => m.def.round === maxRound);
      if (!final?.winner) return [];
      push(1, final.winner);
      push(2, final.loser);
      const third = ms.find((m) => m.def.bracket === "3RD");
      if (third) push(3, third.winner);
      else
        w.filter((m) => m.def.round === maxRound - 1).forEach((m) => {
          if (m.loser) push(3, m.loser);
        });
      return out;
    }
    // double elimination
    const gf = ms.find((m) => m.def.bracket === "GF");
    const gf2 = ms.find((m) => m.def.bracket === "GF2");
    const decider = gf2 && gf2.status !== "skipped" ? gf2 : gf;
    if (!decider?.winner) return [];
    push(1, decider.winner);
    push(2, decider.loser);
    const lb = ms.filter((m) => m.def.bracket === "L");
    if (lb.length) {
      const maxL = Math.max(...lb.map((m) => m.def.round));
      push(3, lb.find((m) => m.def.round === maxL)?.loser);
    }
    return out;
  }
}

function signed(n: number) {
  return n > 0 ? `+${n}` : `${n}`;
}

/** Human description of where a slot's team comes from, e.g. "Winner of #5". */
export function describeSource(s: TournamentState, src: SlotSource): string {
  switch (src.kind) {
    case "team":
      return `Seed ${s.teams[src.teamId]?.seed ?? ""}`.trim();
    case "bye":
      return "Bye";
    case "winner":
      return `Winner of #${s.matches[src.matchId]?.number}`;
    case "loser":
      return `From match #${s.matches[src.matchId]?.number}`;
    case "poolRank": {
      const pool = s.stages[src.stageId]?.pools?.find((p) => p.id === src.poolId);
      return `${pool?.name ?? "Pool"} #${src.rank}`;
    }
  }
}
