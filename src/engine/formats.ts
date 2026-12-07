import type { Id, MatchDef, Pool, ScoringRules, SlotSource, Stage, TournamentEvent } from "./types";

// Generators turn a format description into stages + match definitions.
// They never look at results: advancement is handled by resolve.ts.

export type FormatKind = "rr" | "se" | "de" | "pools_se" | "pools_de";

export const FORMAT_LABELS: Record<FormatKind, string> = {
  rr: "Round robin",
  se: "Single elimination",
  de: "Double elimination",
  pools_se: "Pools → Single elimination",
  pools_de: "Pools → Double elimination",
};

export interface EventConfig {
  id: Id;
  name: string;
  startsAt: string;
  /** Team ids in seed order (best first). */
  teamIds: Id[];
  format: FormatKind;
  rules: ScoringRules;
  /** Rules for the bracket stage of a pools→bracket event. Defaults to `rules`. */
  playoffRules?: ScoringRules;
  pools?: number;
  advancePerPool?: number;
  doubleRoundRobin?: boolean;
  thirdPlace?: boolean;
  /** Double elim: play a second final if the losers-bracket team wins the first. */
  gfReset?: boolean;
  /** Courts open at (ms). See TournamentEvent.callFrom. */
  callFrom?: number | null;
}

export interface BuiltEvent {
  event: TournamentEvent;
  stages: Stage[];
  matches: MatchDef[];
}

class Builder {
  matches: MatchDef[] = [];
  stages: Stage[] = [];
  private n = 0;
  constructor(readonly eventId: Id) {}
  add(m: Omit<MatchDef, "id" | "number" | "eventId">): MatchDef {
    this.n++;
    const def: MatchDef = { ...m, id: `${this.eventId}-m${this.n}`, number: this.n, eventId: this.eventId };
    this.matches.push(def);
    return def;
  }
}

const team = (teamId: Id): SlotSource => ({ kind: "team", teamId });
const winner = (m: MatchDef): SlotSource => ({ kind: "winner", matchId: m.id });
const loser = (m: MatchDef): SlotSource => ({ kind: "loser", matchId: m.id });
const BYE_SRC: SlotSource = { kind: "bye" };

export function nextPow2(n: number): number {
  let p = 2;
  while (p < n) p *= 2;
  return p;
}

/** Standard bracket seed order, e.g. 8 → [1,8,4,5,2,7,3,6], so top seeds meet last. */
export function seedOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const len = order.length * 2;
    order = order.flatMap((s) => [s, len + 1 - s]);
  }
  return order;
}

/** Snake-draft seeds into pools: A B C C B A A B C ... */
export function snakePools<T>(items: T[], poolCount: number): T[][] {
  const pools: T[][] = Array.from({ length: poolCount }, () => []);
  items.forEach((item, i) => {
    const lap = Math.floor(i / poolCount);
    const pos = i % poolCount;
    pools[lap % 2 === 0 ? pos : poolCount - 1 - pos].push(item);
  });
  return pools;
}

/** Circle-method schedule. Returns rounds of index pairs; odd counts get a rotating bye. */
export function circleSchedule(n: number): [number, number][][] {
  const ids: (number | null)[] = Array.from({ length: n }, (_, i) => i);
  if (n % 2 === 1) ids.push(null);
  const m = ids.length;
  const rounds: [number, number][][] = [];
  const arr = [...ids];
  for (let r = 0; r < m - 1; r++) {
    const round: [number, number][] = [];
    for (let i = 0; i < m / 2; i++) {
      const x = arr[i];
      const y = arr[m - 1 - i];
      if (x !== null && y !== null) round.push(r % 2 === 0 ? [x, y] : [y, x]);
    }
    rounds.push(round);
    // rotate all but the first
    arr.splice(1, 0, arr.pop()!);
  }
  return rounds;
}

function buildRoundRobin(
  b: Builder,
  opts: { stageId: Id; name: string; order: number; pools: Pool[]; rules: ScoringRules; double?: boolean; advancePerPool?: number },
) {
  b.stages.push({
    id: opts.stageId,
    eventId: b.eventId,
    name: opts.name,
    type: "rr",
    order: opts.order,
    pools: opts.pools,
    advancePerPool: opts.advancePerPool,
  });
  // Interleave pools round by round so courts fill evenly across pools.
  const schedules = opts.pools.map((p) => circleSchedule(p.entrants.length));
  const passes = opts.double ? 2 : 1;
  const maxRounds = Math.max(...schedules.map((s) => s.length));
  for (let pass = 0; pass < passes; pass++) {
    for (let r = 0; r < maxRounds; r++) {
      opts.pools.forEach((pool, pi) => {
        const round = schedules[pi][r];
        if (!round) return;
        round.forEach(([x, y], order) => {
          const [ea, eb] = pass === 0 ? [x, y] : [y, x];
          b.add({
            stageId: opts.stageId,
            poolId: pool.id,
            bracket: "POOL",
            round: pass * maxRounds + r + 1,
            order,
            a: pool.entrants[ea],
            b: pool.entrants[eb],
            rules: opts.rules,
          });
        });
      });
    }
  }
}

function buildSingleElim(
  b: Builder,
  opts: { stageId: Id; name: string; order: number; entrants: SlotSource[]; rules: ScoringRules; thirdPlace?: boolean },
) {
  b.stages.push({ id: opts.stageId, eventId: b.eventId, name: opts.name, type: "se", order: opts.order });
  const size = nextPow2(opts.entrants.length);
  const order = seedOrder(size);
  const src = (seed: number) => (seed <= opts.entrants.length ? opts.entrants[seed - 1] : BYE_SRC);
  let prev: MatchDef[] = [];
  for (let i = 0; i < size / 2; i++) {
    prev.push(
      b.add({ stageId: opts.stageId, bracket: "W", round: 1, order: i, a: src(order[2 * i]), b: src(order[2 * i + 1]), rules: opts.rules }),
    );
  }
  let round = 1;
  let semis: MatchDef[] = [];
  while (prev.length > 1) {
    round++;
    if (prev.length === 2) semis = prev;
    const next: MatchDef[] = [];
    for (let i = 0; i < prev.length / 2; i++) {
      next.push(
        b.add({ stageId: opts.stageId, bracket: "W", round, order: i, a: winner(prev[2 * i]), b: winner(prev[2 * i + 1]), rules: opts.rules }),
      );
    }
    prev = next;
  }
  if (opts.thirdPlace && semis.length === 2) {
    b.add({ stageId: opts.stageId, bracket: "3RD", round, order: 1, a: loser(semis[0]), b: loser(semis[1]), rules: opts.rules });
  }
}

function buildDoubleElim(
  b: Builder,
  opts: { stageId: Id; name: string; order: number; entrants: SlotSource[]; rules: ScoringRules; gfReset?: boolean },
) {
  b.stages.push({ id: opts.stageId, eventId: b.eventId, name: opts.name, type: "de", order: opts.order });
  const size = nextPow2(opts.entrants.length);
  const n = Math.log2(size);
  const order = seedOrder(size);
  const src = (seed: number) => (seed <= opts.entrants.length ? opts.entrants[seed - 1] : BYE_SRC);
  const R = opts.rules;
  const S = opts.stageId;

  // Winners bracket
  const wb: MatchDef[][] = [];
  wb.push(
    Array.from({ length: size / 2 }, (_, i) =>
      b.add({ stageId: S, bracket: "W", round: 1, order: i, a: src(order[2 * i]), b: src(order[2 * i + 1]), rules: R }),
    ),
  );
  for (let r = 2; r <= n; r++) {
    const prev = wb[r - 2];
    wb.push(
      Array.from({ length: prev.length / 2 }, (_, i) =>
        b.add({ stageId: S, bracket: "W", round: r, order: i, a: winner(prev[2 * i]), b: winner(prev[2 * i + 1]), rules: R }),
      ),
    );
  }

  // Losers bracket: 2(n-1) rounds. Odd rounds pair survivors; even rounds take
  // the next wave of winners-bracket losers (order flipped to avoid rematches).
  let lbChampion: SlotSource;
  if (n === 1) {
    lbChampion = loser(wb[0][0]);
  } else {
    let lbPrev: MatchDef[] = [];
    let lbRound = 0;
    for (let k = 1; k <= n - 1; k++) {
      // odd round
      lbRound++;
      const odd: MatchDef[] = [];
      if (k === 1) {
        const w1 = wb[0];
        for (let i = 0; i < w1.length / 2; i++)
          odd.push(b.add({ stageId: S, bracket: "L", round: lbRound, order: i, a: loser(w1[2 * i]), b: loser(w1[2 * i + 1]), rules: R }));
      } else {
        for (let i = 0; i < lbPrev.length / 2; i++)
          odd.push(
            b.add({ stageId: S, bracket: "L", round: lbRound, order: i, a: winner(lbPrev[2 * i]), b: winner(lbPrev[2 * i + 1]), rules: R }),
          );
      }
      // even round
      lbRound++;
      const drop = wb[k]; // winners-bracket round k+1
      const dropOrder = k % 2 === 1 ? [...drop].reverse() : drop;
      const even = odd.map((m, i) =>
        b.add({ stageId: S, bracket: "L", round: lbRound, order: i, a: loser(dropOrder[i]), b: winner(m), rules: R }),
      );
      lbPrev = even;
    }
    lbChampion = winner(lbPrev[0]);
  }

  const wbFinal = wb[n - 1][0];
  const gf = b.add({ stageId: S, bracket: "GF", round: 1, order: 0, a: winner(wbFinal), b: lbChampion, rules: R });
  if (opts.gfReset) {
    b.add({ stageId: S, bracket: "GF2", round: 2, order: 0, a: loser(gf), b: winner(gf), rules: R, onlyIfWinnerFromB: gf.id });
  }
}

/** Builds stages + matches for an event from a format description. */
export function buildEvent(cfg: EventConfig): BuiltEvent {
  const b = new Builder(cfg.id);
  const entrants = cfg.teamIds.map(team);
  const playoffRules = cfg.playoffRules ?? cfg.rules;

  switch (cfg.format) {
    case "rr":
      buildRoundRobin(b, {
        stageId: `${cfg.id}-s1`,
        name: "Round robin",
        order: 1,
        pools: [{ id: `${cfg.id}-p1`, name: "Pool", entrants }],
        rules: cfg.rules,
        double: cfg.doubleRoundRobin,
      });
      break;
    case "se":
      buildSingleElim(b, { stageId: `${cfg.id}-s1`, name: "Bracket", order: 1, entrants, rules: cfg.rules, thirdPlace: cfg.thirdPlace });
      break;
    case "de":
      buildDoubleElim(b, { stageId: `${cfg.id}-s1`, name: "Bracket", order: 1, entrants, rules: cfg.rules, gfReset: cfg.gfReset });
      break;
    case "pools_se":
    case "pools_de": {
      const poolCount = Math.max(1, cfg.pools ?? 2);
      const adv = Math.max(1, cfg.advancePerPool ?? 2);
      const poolStageId = `${cfg.id}-s1`;
      const letters = "ABCDEFGHIJKLMNOP";
      const pools: Pool[] = snakePools(entrants, poolCount).map((ents, i) => ({
        id: `${cfg.id}-p${letters[i]}`,
        name: `Pool ${letters[i]}`,
        entrants: ents,
      }));
      buildRoundRobin(b, {
        stageId: poolStageId,
        name: "Pool play",
        order: 1,
        pools,
        rules: cfg.rules,
        double: cfg.doubleRoundRobin,
        advancePerPool: adv,
      });
      // Seed the playoff: all pool winners, then all runners-up, ... This
      // crosses pools in round one (A1 vs B2, B1 vs A2).
      const playoffEntrants: SlotSource[] = [];
      for (let rank = 1; rank <= adv; rank++)
        for (const p of pools) playoffEntrants.push({ kind: "poolRank", stageId: poolStageId, poolId: p.id, rank });
      const opts = { stageId: `${cfg.id}-s2`, name: "Playoff", order: 2, entrants: playoffEntrants, rules: playoffRules };
      if (cfg.format === "pools_se") buildSingleElim(b, { ...opts, thirdPlace: cfg.thirdPlace });
      else buildDoubleElim(b, { ...opts, gfReset: cfg.gfReset });
      break;
    }
  }

  return {
    event: {
      id: cfg.id,
      name: cfg.name,
      formatLabel: FORMAT_LABELS[cfg.format],
      stageIds: b.stages.map((s) => s.id),
      startsAt: cfg.startsAt,
      ...(cfg.callFrom ? { callFrom: cfg.callFrom } : {}),
    },
    stages: b.stages,
    matches: b.matches,
  };
}
