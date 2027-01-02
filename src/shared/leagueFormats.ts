// League formats: how a night's games are built and how the season is ranked.
// Each one is a format clubs commonly run for pickleball leagues:
//
//  rotating  Rotating-partner round robin ("mixer"): new partners every round.
//  fixed     Fixed partners: pairs stay together all season and play other pairs.
//  river     Up and down the river (also called King of the Court): winners move
//            up a court, losers move down, partners split every round.
//  split     Winners stay, others split: a variation of the river. Winning pairs
//            move up a court together, losing pairs move down together, and the
//            losing pairs that meet on the bottom court split into new partners.
//  ladder    Ladder league: players are ranked all season. Each night they're
//            grouped onto courts by rank, play everyone on their court, and the
//            top player on each court moves up a court while the bottom moves down.
//  singles   Singles round robin: one against one, new opponent every round.
//  team      Team league (MLP style): named teams play team-vs-team matches made
//            of several games (say women's, men's and two mixed doubles), with
//            an optional DreamBreaker singles tiebreak.
//
// Every format produces the same thing: rounds of games between two sides of
// player ids (one id a side for singles), so scoring and standings are shared.

import { sortIds } from "./names";
import type { LeagueGame, LeagueNight, LeagueRound, Squad, StandingRow } from "./league";

export type FormatKind = "rotating" | "fixed" | "river" | "split" | "ladder" | "singles" | "team";

/** Formats whose next round is built from the last round's results (river and its variation). */
export const isRiverKind = (k: FormatKind) => k === "river" || k === "split";

/** One game of a team match. */
export type SlotKind = "wd" | "md" | "mx" | "open" | "singles";
/** A game in a match, including the tiebreak. */
export type MatchSlot = SlotKind | "dreambreaker";

export const SLOT_LABELS: Record<MatchSlot, string> = {
  wd: "Women's doubles",
  md: "Men's doubles",
  mx: "Mixed doubles",
  open: "Doubles",
  singles: "Singles",
  dreambreaker: "DreamBreaker",
};
export const SLOT_ORDER: SlotKind[] = ["wd", "md", "mx", "open", "singles"];

export interface MatchSetup {
  /** The games in every match, in playing order. */
  slots: SlotKind[];
  /** A tied match is decided by a DreamBreaker: singles, rally scoring to 21, the whole team taking turns. */
  dreambreaker: boolean;
}

export const MATCH_PRESETS: { id: string; name: string; setup: MatchSetup }[] = [
  { id: "mlp", name: "MLP style: women's, men's and 2 mixed doubles", setup: { slots: ["wd", "md", "mx", "mx"], dreambreaker: true } },
  { id: "open4", name: "4 doubles games, any players", setup: { slots: ["open", "open", "open", "open"], dreambreaker: true } },
  { id: "open3", name: "3 doubles games (no tie possible)", setup: { slots: ["open", "open", "open"], dreambreaker: false } },
  { id: "dual", name: "Dual: 2 doubles and 2 singles", setup: { slots: ["open", "open", "singles", "singles"], dreambreaker: true } },
];
export const DEFAULT_MATCH: MatchSetup = MATCH_PRESETS[0].setup;
export const MAX_SLOTS = 7;
/** DreamBreakers are rally scoring to 21, win by 2. */
export const DREAMBREAKER_TO = 21;
export type Scoring = "sideout" | "rally";
export type RankBy = "wins" | "winPct";

export interface LeagueFormat {
  kind: FormatKind;
  /** Side-out (traditional: only the serving side scores) or rally (a point every rally). */
  scoring: Scoring;
  /** 2 = win by two (the standard); 1 = first to the target wins. */
  winBy: 1 | 2;
  /** How the season standings are ranked (ladder leagues rank by ladder position). */
  rankBy: RankBy;
  /** Team leagues: what a match is made of. */
  match: MatchSetup;
}

export const DEFAULT_FORMAT: LeagueFormat = { kind: "rotating", scoring: "sideout", winBy: 2, rankBy: "wins", match: DEFAULT_MATCH };

export const FORMATS: Record<FormatKind, { name: string; also?: string; summary: string; how: string[] }> = {
  rotating: {
    name: "Rotating partners",
    also: "Social round robin, mixer",
    summary: "New partner every round. Great for meeting everyone.",
    how: ["New partner and opponents every round.", "Sit-outs are shared fairly.", "Every game you win counts toward your standing."],
  },
  fixed: {
    name: "Fixed partners",
    also: "Doubles team league",
    summary: "Same partner all season, playing other pairs.",
    how: ["The organizer sets the pairs on the Players tab.", "Pairs play new opponents each session.", "Standings: games won, then point difference."],
  },
  river: {
    name: "Up and down the river",
    also: "King of the Court",
    summary: "Win to move up a court, or move down and try again. New partner every round.",
    how: [
      "Round 1 is random. Court 1 is the top court.",
      "Winners move up a court, the other pair moves down, and everyone splits from their partner.",
      "Winners on Court 1 in the last round are King or Queen of the Court.",
    ],
  },
  split: {
    name: "Winners stay, others split",
    summary: "Winning pairs move up together. Other pairs move down and mix on the bottom court.",
    how: [
      "Round 1 is random. Court 1 is the top court.",
      "Winners move up a court and keep their partner.",
      "The other pair moves down a court. On the bottom court, pairs who moved down split and get new partners.",
      "Winners on Court 1 in the last round are King or Queen of the Court.",
    ],
  },
  ladder: {
    name: "Ladder",
    also: "Box league, court ladder",
    summary: "Season-long ranking. Win to climb.",
    how: [
      "Courts of 4 or 5 are filled by ladder position. New players start at the bottom.",
      "You partner each player on your court once.",
      "After the session, each court's best player moves up and its last moves down.",
    ],
  },
  team: {
    name: "Team league",
    also: "MLP style",
    summary: "Named teams play matches of several games.",
    how: [
      "The organizer sets the teams on the Players tab.",
      "Each session, teams play a team they haven't met yet.",
      "A match is a set of games (like women's, men's and mixed doubles). The organizer can change who plays.",
      "Most games wins. A tie goes to a DreamBreaker: singles, rally scoring to 21.",
      "Standings: matches won, then games won, then point difference.",
    ],
  },
  singles: {
    name: "Singles",
    also: "Singles round robin",
    summary: "One against one, new opponent every round.",
    how: ["New opponent every round.", "Sit-outs are shared fairly.", "Every game you win counts toward your standing."],
  },
};

export const FORMAT_ORDER: FormatKind[] = ["rotating", "fixed", "river", "split", "ladder", "singles", "team"];

/** "Women's doubles, Men's doubles, 2 × Mixed doubles + DreamBreaker" */
export function matchLabel(m: MatchSetup): string {
  const parts: string[] = [];
  for (const s of m.slots) {
    const last = parts[parts.length - 1];
    const label = SLOT_LABELS[s];
    const rep = last?.match(/^(\d+) × (.*)$/);
    if (rep && rep[2] === label) parts[parts.length - 1] = `${Number(rep[1]) + 1} × ${label}`;
    else if (last === label) parts[parts.length - 1] = `2 × ${label}`;
    else parts.push(label);
  }
  return parts.join(", ") + (m.dreambreaker ? " + DreamBreaker if tied" : "");
}

function parseMatch(raw: unknown): MatchSetup {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const slots = Array.isArray(r.slots) ? r.slots.filter((s): s is SlotKind => SLOT_ORDER.includes(s as SlotKind)).slice(0, MAX_SLOTS) : [];
  return slots.length ? { slots, dreambreaker: r.dreambreaker !== false } : DEFAULT_MATCH;
}

/** "Side-out scoring · games to 11, win by 2" */
export function scoringLabel(f: Pick<LeagueFormat, "scoring" | "winBy">, gamesTo: number): string {
  return `${f.scoring === "rally" ? "Rally" : "Side-out"} scoring · games to ${gamesTo}, ${f.winBy === 2 ? "win by 2" : "first to " + gamesTo + " wins"}`;
}

/** Reads a stored or submitted format, filling in anything missing with the defaults. */
export function parseFormat(raw: unknown): LeagueFormat {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    kind: FORMAT_ORDER.includes(r.kind as FormatKind) ? (r.kind as FormatKind) : DEFAULT_FORMAT.kind,
    scoring: r.scoring === "rally" ? "rally" : "sideout",
    winBy: r.winBy === 1 ? 1 : 2,
    rankBy: r.rankBy === "winPct" ? "winPct" : "wins",
    match: parseMatch(r.match),
  };
}

/** Throws a readable message unless `raw` is a complete format choice. */
export function checkFormat(raw: unknown): LeagueFormat {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!FORMAT_ORDER.includes(r.kind as FormatKind)) throw new Error("Pick a league format.");
  if (r.scoring !== "sideout" && r.scoring !== "rally") throw new Error("Pick side-out or rally scoring.");
  if (r.winBy !== 1 && r.winBy !== 2) throw new Error("Pick win by 1 or win by 2.");
  if (r.rankBy !== undefined && r.rankBy !== "wins" && r.rankBy !== "winPct") throw new Error("Pick how standings are ranked.");
  if (r.kind === "team" && r.match !== undefined) {
    const m = r.match as Record<string, unknown>;
    if (!m || !Array.isArray(m.slots) || !m.slots.length) throw new Error("A match needs at least one game.");
    if (m.slots.length > MAX_SLOTS) throw new Error(`A match can have up to ${MAX_SLOTS} games.`);
    if (!m.slots.every((s) => SLOT_ORDER.includes(s as SlotKind))) throw new Error("Pick a type for every game in the match.");
  }
  return parseFormat(r);
}

/** How many players stand on one side of a game. */
export const sideSize = (kind: FormatKind) => (kind === "singles" ? 1 : 2);

/** Fewest players a night can start with. */
export const minPlayers = (kind: FormatKind) => (kind === "singles" ? 2 : 4);

/** Players a team needs at a night to play a match with these games. */
export const playersNeeded = (m: MatchSetup) => (m.slots.some((s) => s !== "singles") ? 2 : 1);

// ---- Scheduling helpers ---------------------------------------------------------

const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);
const unitKey = (u: string[]) => [...u].sort().join("+");

function shuffle<T>(xs: T[], rand: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Round robin between fixed units: teams of two (fixed partners) or single
 * players (singles). Each round fills as many courts as there are pairs of
 * units; whoever has sat out least sits next, and opponents repeat as little
 * as possible.
 */
export function scheduleUnits(units: string[][], courts: number, rounds: number, rand: () => number = Math.random): LeagueRound[] {
  const perRound = Math.min(courts, Math.floor(units.length / 2));
  if (perRound < 1) throw new Error(units[0]?.length === 1 ? "A singles session needs at least 2 players and 1 court." : "A session needs at least 2 teams and 1 court.");
  const keys = units.map(unitKey);
  const byes = new Map(keys.map((k) => [k, 0]));
  const met = new Map<string, number>();
  const out: LeagueRound[] = [];
  const idx = units.map((_, i) => i);
  for (let r = 0; r < rounds; r++) {
    const sitCount = units.length - perRound * 2;
    const order = shuffle(idx, rand).sort((x, y) => byes.get(keys[x])! - byes.get(keys[y])!);
    const sitting = order.slice(0, sitCount);
    const playing = order.slice(sitCount);
    sitting.forEach((i) => byes.set(keys[i], byes.get(keys[i])! + 1));
    let best: { games: [number, number][]; cost: number } | null = null;
    for (let attempt = 0; attempt < 300; attempt++) {
      const s = shuffle(playing, rand);
      const games: [number, number][] = [];
      let cost = 0;
      for (let g = 0; g < perRound; g++) {
        const [x, y] = [s[2 * g], s[2 * g + 1]];
        games.push([x, y]);
        cost += (met.get(pairKey(keys[x], keys[y])) ?? 0) ** 2;
      }
      if (!best || cost < best.cost) best = { games, cost };
      if (cost === 0) break;
    }
    for (const [x, y] of best!.games) met.set(pairKey(keys[x], keys[y]), (met.get(pairKey(keys[x], keys[y])) ?? 0) + 1);
    out.push({
      games: best!.games.map(([x, y], i) => ({ court: i + 1, a: [...units[x]], b: [...units[y]], score: null })),
      byes: sitting.flatMap((i) => units[i]),
    });
  }
  return out;
}

/** The three ways to split four players into two teams. */
const splits = ([p1, p2, p3, p4]: string[]): [string[], string[]][] => [
  [[p1, p2], [p3, p4]],
  [[p1, p3], [p2, p4]],
  [[p1, p4], [p2, p3]],
];

/** Partnerships already played tonight. */
function partnerCounts(rounds: LeagueRound[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rounds) for (const g of r.games) for (const side of [g.a, g.b]) if (side.length === 2) m.set(pairKey(side[0], side[1]), (m.get(pairKey(side[0], side[1])) ?? 0) + 1);
  return m;
}

/** Of the three splits of a court's four players, the one with the fewest repeat partners. */
function freshestSplit(four: string[], partners: Map<string, number>): [string[], string[]] {
  let pick = splits(four)[0];
  let cost = Infinity;
  for (const [a, b] of splits(four)) {
    const c = (partners.get(pairKey(a[0], a[1])) ?? 0) + (partners.get(pairKey(b[0], b[1])) ?? 0);
    if (c < cost) [pick, cost] = [[a, b], c];
  }
  return pick;
}

// ---- Up and down the river --------------------------------------------------------

/** Round 1 of a river night: a random draw onto the courts. */
export function riverFirstRound(players: string[], courts: number, rand: () => number = Math.random): LeagueRound {
  const perRound = Math.min(courts, Math.floor(players.length / 4));
  if (perRound < 1) throw new Error("A league session needs at least 4 players and 1 court.");
  const s = shuffle(players, rand);
  const playing = s.slice(0, perRound * 4);
  return {
    games: Array.from({ length: perRound }, (_, c) => {
      const [a, b] = splits(playing.slice(c * 4, c * 4 + 4))[0];
      return { court: c + 1, a, b, score: null };
    }),
    byes: s.slice(perRound * 4),
  };
}

/**
 * The next river round from a finished one: on each court the winners move up
 * a court (Court 1's stay) and the losers move down (the bottom court's stay).
 * Players who sat out come back in on the bottom court, and the bottom court's
 * losers sit out in their place. Everyone splits from the partner they just had.
 */
export function riverNextRound(prev: LeagueRound, earlier: LeagueRound[]): LeagueRound {
  const games = [...prev.games].sort((x, y) => x.court - y.court);
  if (games.some((g) => !g.score)) throw new Error("Enter every score from this round first.");
  const n = games.length;
  const slots: string[][] = Array.from({ length: n }, () => []);
  games.forEach((g, i) => {
    const aWon = g.score![0] > g.score![1];
    const [win, lose] = aWon ? [g.a, g.b] : [g.b, g.a];
    slots[Math.max(0, i - 1)].push(...win);
    slots[Math.min(n - 1, i + 1)].push(...lose);
  });
  // Sit-outs rotate through the bottom court.
  let sitting: string[] = [];
  if (prev.byes.length) {
    const bottom = slots[n - 1];
    const k = Math.min(prev.byes.length, bottom.length);
    // The bottom court's losers are the last ones pushed onto it.
    sitting = bottom.splice(bottom.length - k, k);
    bottom.push(...prev.byes.slice(0, k));
    sitting.push(...prev.byes.slice(k));
  }
  const partners = partnerCounts([...earlier, prev]);
  return {
    games: slots.map((four, i) => {
      const [a, b] = freshestSplit(four, partners);
      return { court: i + 1, a, b, score: null };
    }),
    byes: sitting,
  };
}

/**
 * The next "winners stay, others split" round from a finished one.
 *
 * Winning pairs move up a court together (Court 1's stay) and losing pairs move
 * down a court together. So Court 1 has two winning pairs, each middle court a
 * winning pair from below against a losing pair from above, and the bottom
 * court two losing pairs, which split into new partners. With one court the
 * pairs stay as they are.
 *
 * Players who sat out take the places of the bottom court's losers, who sit
 * out instead. Whoever has waited longest comes in first.
 */
export function splitNextRound(prev: LeagueRound, earlier: LeagueRound[]): LeagueRound {
  const games = [...prev.games].sort((x, y) => x.court - y.court);
  if (games.some((g) => !g.score)) throw new Error("Enter every score from this round first.");
  const n = games.length;
  const winners = games.map((g) => [...(g.score![0] > g.score![1] ? g.a : g.b)]);
  const losers = games.map((g) => [...(g.score![0] > g.score![1] ? g.b : g.a)]);
  const history = [...earlier, prev];

  // Sit-outs swap with the bottom court's losers, fewest sit-outs first.
  let sitting: string[] = [];
  if (prev.byes.length) {
    const sat = (p: string) => history.filter((r) => r.byes.includes(p)).length;
    const k = Math.min(prev.byes.length, 2);
    const bottom = losers[n - 1].sort((x, y) => sat(x) - sat(y));
    const out = bottom.splice(0, k);
    bottom.push(...prev.byes.slice(0, k));
    sitting = [...prev.byes.slice(k), ...out];
  }

  const partners = partnerCounts(history);
  const court = (j: number): [string[], string[]] => {
    if (n === 1) return [winners[0], losers[0]];
    if (j === 0) return [winners[0], winners[1]];
    if (j < n - 1) return [winners[j + 1], losers[j - 1]];
    return freshestSplit([...losers[n - 2], ...losers[n - 1]], partners);
  };
  return {
    games: games.map((_, j) => {
      const [a, b] = court(j);
      return { court: j + 1, a, b, score: null };
    }),
    byes: sitting,
  };
}

// ---- Ladder ------------------------------------------------------------------------

/** Court sizes for a ladder night: groups of 4, with the leftovers making the bottom courts 5s. */
export function ladderGroups(n: number, courts: number): number[] {
  const groups = Math.floor(n / 4);
  if (groups < 1) throw new Error("A ladder session needs at least 4 players.");
  const extra = n - groups * 4;
  if (groups > courts) throw new Error(`${n} players need ${groups} courts for a ladder session, and the league has ${courts}. Add courts in Edit league, or check in fewer players.`);
  if (extra > groups) throw new Error(`${n} players can't be split into courts of 4 or 5. Check in ${n - extra} or ${(groups + 1) * 4} players.`);
  return Array.from({ length: groups }, (_, i) => (i >= groups - extra ? 5 : 4));
}

/** Every player partners every other player on the court once: 3 rounds for 4 players, 5 for 5. */
function courtRounds(players: string[]): [string[], string[], string | null][] {
  if (players.length === 4) return splits(players).map(([a, b]) => [a, b, null]);
  // Five players: each round one sits, and the 10 partnerships are each played once.
  const want = new Set<string>();
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) want.add(pairKey(players[i], players[j]));
  const rounds: [string[], string[], string | null][] = [];
  const search = (sit: number, used: Set<string>): boolean => {
    if (sit === 5) return true;
    const four = players.filter((_, i) => i !== sit);
    for (const [a, b] of splits(four)) {
      const ka = pairKey(a[0], a[1]);
      const kb = pairKey(b[0], b[1]);
      if (used.has(ka) || used.has(kb)) continue;
      used.add(ka).add(kb);
      rounds.push([a, b, players[sit]]);
      if (search(sit + 1, used)) return true;
      rounds.pop();
      used.delete(ka);
      used.delete(kb);
    }
    return false;
  };
  search(0, new Set());
  return rounds;
}

/** A ladder night: players in ladder order fill the courts top-down, and each court plays its own round robin. */
export function ladderNight(playersInLadderOrder: string[], courts: number): LeagueRound[] {
  const sizes = ladderGroups(playersInLadderOrder.length, courts);
  let at = 0;
  const perCourt = sizes.map((size) => {
    const group = playersInLadderOrder.slice(at, at + size);
    at += size;
    return courtRounds(group);
  });
  const roundCount = Math.max(...perCourt.map((r) => r.length));
  return Array.from({ length: roundCount }, (_, r) => {
    const games = perCourt.flatMap((rs, c) => (rs[r] ? [{ court: c + 1, a: rs[r][0], b: rs[r][1], score: null }] : []));
    const byes = perCourt.flatMap((rs) => (rs[r]?.[2] ? [rs[r][2]!] : []));
    return { games, byes };
  });
}

/**
 * The ladder after every finished night, in order. Start: join order. After a
 * night, each court's players are ranked by games won, then point difference,
 * then their place before the night; the best on each court swaps with the
 * worst on the court above. Players who missed the night keep their place.
 */
export function ladderOrder(joinOrder: string[], nights: LeagueNight[]): string[] {
  let ladder = [...joinOrder];
  for (const n of [...nights].sort((x, y) => x.week - y.week)) {
    if (n.status !== "done" || !n.rounds.length) continue;
    // Courts as they were played.
    const courts = new Map<number, Set<string>>();
    const rec = new Map<string, { w: number; d: number }>();
    for (const r of n.rounds)
      for (const g of r.games) {
        const set = courts.get(g.court) ?? new Set<string>();
        courts.set(g.court, set);
        for (const id of [...g.a, ...g.b]) set.add(id);
        if (!g.score) continue;
        for (const [side, pf, pa] of [
          [g.a, g.score[0], g.score[1]],
          [g.b, g.score[1], g.score[0]],
        ] as const)
          for (const id of side) {
            const x = rec.get(id) ?? { w: 0, d: 0 };
            x.w += pf > pa ? 1 : 0;
            x.d += pf - pa;
            rec.set(id, x);
          }
      }
    // Match-ups can be edited, so someone may have played on two courts. They're ranked
    // on the one they played most (the higher court if even), so nobody is ranked twice.
    const games = new Map<string, Map<number, number>>();
    for (const r of n.rounds)
      for (const g of r.games)
        for (const id of [...g.a, ...g.b]) {
          const per = games.get(id) ?? new Map<number, number>();
          games.set(id, per.set(g.court, (per.get(g.court) ?? 0) + 1));
        }
    for (const [id, per] of games) {
      const [home] = [...per].sort(([c1, n1], [c2, n2]) => n2 - n1 || c1 - c2)[0];
      for (const c of per.keys()) if (c !== home) courts.get(c)!.delete(id);
    }
    const pos = new Map(ladder.map((id, i) => [id, i]));
    const ranked = [...courts.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, set]) =>
        [...set]
          .filter((id) => pos.has(id))
          .sort((x, y) => {
            const rx = rec.get(x) ?? { w: 0, d: 0 };
            const ry = rec.get(y) ?? { w: 0, d: 0 };
            return ry.w - rx.w || ry.d - rx.d || pos.get(x)! - pos.get(y)!;
          }),
      );
    for (let c = 1; c < ranked.length; c++) {
      const up = ranked[c][0];
      const down = ranked[c - 1][ranked[c - 1].length - 1];
      if (up === undefined || down === undefined) continue;
      ranked[c][0] = down;
      ranked[c - 1][ranked[c - 1].length - 1] = up;
    }
    const newOrder = ranked.flat();
    // Played players fill the ladder spots they held, in their new order.
    const spots = ladder.map((id, i) => (newOrder.includes(id) ? i : -1)).filter((i) => i >= 0).sort((a, b) => a - b);
    const next = [...ladder];
    spots.forEach((spot, i) => (next[spot] = newOrder[i]));
    ladder = next;
  }
  // Anyone who joined but isn't listed yet goes to the bottom.
  return [...ladder, ...joinOrder.filter((id) => !ladder.includes(id))];
}

// ---- Standings ----------------------------------------------------------------------

/**
 * Orders standings rows for the format. Ladder: by ladder position. Win
 * percentage: fairer when people miss nights. Otherwise most games won.
 * Ties: point difference, then points scored, then name.
 */
export function rankStandings(rows: StandingRow[], f: LeagueFormat, ladder?: string[]): StandingRow[] {
  const pct = (r: StandingRow) => (r.played ? r.wins / r.played : 0);
  const tie = (x: StandingRow, y: StandingRow) => y.pointsFor - y.pointsAgainst - (x.pointsFor - x.pointsAgainst) || y.pointsFor - x.pointsFor || x.name.localeCompare(y.name);
  if (f.kind === "ladder" && ladder) {
    const pos = new Map(ladder.map((id, i) => [id, i]));
    return [...rows].sort((x, y) => (pos.get(x.userId) ?? 1e9) - (pos.get(y.userId) ?? 1e9) || tie(x, y));
  }
  if (f.rankBy === "winPct") return [...rows].sort((x, y) => pct(y) - pct(x) || y.wins - x.wins || tie(x, y));
  return [...rows].sort((x, y) => y.wins - x.wins || tie(x, y));
}

/** Fixed partners: one row per team, named "Ann & Ben". */
export function teamStandings(rows: StandingRow[], teams: string[][], names: Record<string, string>): StandingRow[] {
  const byId = new Map(rows.map((r) => [r.userId, r]));
  return teams
    .map((t) => {
      const first = byId.get(t[0]) ?? byId.get(t[1]);
      const name = sortIds(names, t).map((id) => names[id] ?? "Player").join(" & ");
      return first
        ? { ...first, userId: unitKey(t), name }
        : { userId: unitKey(t), name, nights: 0, played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 };
    });
}

// ---- Team leagues -------------------------------------------------------------------

/** Matches already played between two teams, from earlier nights. */
export function teamMeetings(nights: LeagueNight[]): Map<string, number> {
  const met = new Map<string, number>();
  for (const n of nights) {
    const seen = new Set<string>();
    for (const r of n.rounds) for (const g of r.games) if (g.match) seen.add(pairKey(g.match.a, g.match.b));
    for (const k of seen) met.set(k, (met.get(k) ?? 0) + 1);
  }
  return met;
}

/**
 * A fair lineup for one team across a match: each game takes the players
 * who've played the fewest games so far, so everyone plays about the same.
 */
export function autoLineup(players: string[], slots: SlotKind[]): string[][] {
  const count = new Map(players.map((p) => [p, 0]));
  const partnered = new Set<string>();
  return slots.map((slot) => {
    const need = slot === "singles" ? 1 : 2;
    const order = [...players].sort((x, y) => count.get(x)! - count.get(y)! || players.indexOf(x) - players.indexOf(y));
    let pick = order.slice(0, need);
    if (need === 2) {
      // Prefer a partnership that hasn't played together yet, among the least-played players.
      const low = order.filter((p) => count.get(p)! <= count.get(order[1])!);
      outer: for (let i = 0; i < low.length; i++)
        for (let j = i + 1; j < low.length; j++)
          if (!partnered.has(pairKey(low[i], low[j]))) {
            pick = [low[i], low[j]];
            break outer;
          }
      partnered.add(pairKey(pick[0], pick[1]));
    }
    for (const p of pick) count.set(p, count.get(p)! + 1);
    return pick;
  });
}

/**
 * A team-league night: teams with enough players are paired against the teams
 * they've met least, one match per court, and every match lists its games in
 * order (round k = game k of every match). Teams without enough players, or
 * left over, sit out.
 */
export function teamNight(squads: Squad[], present: string[], m: MatchSetup, courts: number, history: LeagueNight[], rand: () => number = Math.random): LeagueRound[] {
  const here = new Set(present);
  const need = playersNeeded(m);
  const ready = squads.map((s) => ({ ...s, players: s.players.filter((p) => here.has(p)) })).filter((s) => s.players.length >= need);
  if (ready.length < 2) throw new Error(`A team session needs at least 2 teams with ${need} or more players checked in.`);
  const matches = Math.min(courts, Math.floor(ready.length / 2));
  const met = teamMeetings(history);
  let best: { pairs: [number, number][]; cost: number } | null = null;
  for (let attempt = 0; attempt < 300; attempt++) {
    const s = shuffle(ready.map((_, i) => i), rand);
    const pairs: [number, number][] = [];
    let cost = 0;
    for (let k = 0; k < matches; k++) {
      pairs.push([s[2 * k], s[2 * k + 1]]);
      cost += (met.get(pairKey(ready[s[2 * k]].id, ready[s[2 * k + 1]].id)) ?? 0) ** 2;
    }
    if (!best || cost < best.cost) best = { pairs, cost };
    if (cost === 0) break;
  }
  const playing = new Set(best!.pairs.flat());
  const sittingTeams = ready.filter((_, i) => !playing.has(i));
  const notReady = squads.filter((s) => !ready.some((r) => r.id === s.id));
  const byes = [...sittingTeams.flatMap((s) => s.players), ...notReady.flatMap((s) => s.players.filter((p) => here.has(p)))];
  const lineups = best!.pairs.map(([x, y]) => [autoLineup(ready[x].players, m.slots), autoLineup(ready[y].players, m.slots)]);
  return m.slots.map((slot, k) => ({
    games: best!.pairs.map(([x, y], c) => ({
      court: c + 1,
      a: lineups[c][0][k],
      b: lineups[c][1][k],
      score: null,
      match: { a: ready[x].id, b: ready[y].id, slot },
    })),
    byes: k === 0 ? byes : [],
  }));
}

/**
 * Changes which teams meet on a team night that's under way. Pairings that stay
 * keep their games and lineups (on a new court if it moved); new ones get a fair
 * lineup from the players who are here.
 */
export function rematchTeams(night: Pick<LeagueNight, "rounds" | "present">, matches: { court: number; a: string; b: string }[], squads: Squad[], m: MatchSetup): LeagueRound[] {
  const here = new Set(night.present);
  const players = (id: string) => squads.find((s) => s.id === id)?.players.filter((p) => here.has(p)) ?? [];
  const same = (g: LeagueGame, x: { a: string; b: string }) => !!g.match && ((g.match.a === x.a && g.match.b === x.b) || (g.match.a === x.b && g.match.b === x.a));
  const kept = (x: { a: string; b: string }) => night.rounds.some((r) => r.games.some((g) => same(g, x)));
  const sorted = [...matches].sort((x, y) => x.court - y.court);
  const fresh = new Map(sorted.filter((x) => !kept(x)).map((x) => [x, [autoLineup(players(x.a), m.slots), autoLineup(players(x.b), m.slots)]]));
  const playing = new Set(sorted.flatMap((x) => [...players(x.a), ...players(x.b)]));
  const rounds: LeagueRound[] = [];
  for (let k = 0; k < Math.max(m.slots.length, night.rounds.length); k++) {
    const games = sorted.flatMap((x): LeagueGame[] => {
      const lineups = fresh.get(x);
      if (!lineups) return (night.rounds[k]?.games ?? []).filter((g) => same(g, x)).map((g) => ({ ...g, court: x.court }));
      return m.slots[k] ? [{ court: x.court, a: lineups[0][k], b: lineups[1][k], score: null, match: { a: x.a, b: x.b, slot: m.slots[k] } }] : [];
    });
    if (games.length) rounds.push({ games, byes: k === 0 ? night.present.filter((p) => !playing.has(p)) : [] });
  }
  return rounds;
}

export interface MatchResult {
  a: string;
  b: string;
  court: number;
  /** Games won by team a and team b, the DreamBreaker included. */
  games: [number, number];
  points: [number, number];
  /** Every game, the DreamBreaker included, has a score. */
  done: boolean;
  /** The winning team's id, once decided. */
  winner: string | null;
  /** Regular games all scored and level: time for a DreamBreaker. */
  tied: boolean;
  hasDreambreaker: boolean;
}

/** Each match on a night, with its running score. */
export function matchResults(night: Pick<LeagueNight, "rounds">): MatchResult[] {
  const out = new Map<string, MatchResult>();
  for (const r of night.rounds)
    for (const g of r.games) {
      if (!g.match) continue;
      const key = `${g.match.a}|${g.match.b}|${g.court}`;
      const m = out.get(key) ?? { a: g.match.a, b: g.match.b, court: g.court, games: [0, 0] as [number, number], points: [0, 0] as [number, number], done: true, winner: null, tied: false, hasDreambreaker: false };
      out.set(key, m);
      if (g.match.slot === "dreambreaker") m.hasDreambreaker = true;
      if (!g.score) {
        m.done = false;
        continue;
      }
      m.games[g.score[0] > g.score[1] ? 0 : 1]++;
      m.points[0] += g.score[0];
      m.points[1] += g.score[1];
    }
  for (const m of out.values()) {
    if (m.done && m.games[0] !== m.games[1]) m.winner = m.games[0] > m.games[1] ? m.a : m.b;
    m.tied = m.done && m.games[0] === m.games[1] && !m.hasDreambreaker;
  }
  return [...out.values()].sort((x, y) => x.court - y.court);
}

/** Adds a DreamBreaker to every tied match that doesn't have one yet. Returns whether anything was added. */
export function addDreambreakers(night: LeagueNight, squads: Squad[]): boolean {
  const tied = matchResults(night).filter((m) => m.tied);
  if (!tied.length) return false;
  const team = (id: string) => squads.find((s) => s.id === id)?.players.filter((p) => night.present.includes(p)) ?? [];
  const games: LeagueGame[] = tied.map((m) => ({ court: m.court, a: team(m.a).slice(0, 4), b: team(m.b).slice(0, 4), score: null, match: { a: m.a, b: m.b, slot: "dreambreaker" } }));
  const last = night.rounds[night.rounds.length - 1];
  if (last && last.games.every((g) => g.match?.slot === "dreambreaker")) last.games.push(...games);
  else night.rounds.push({ games, byes: [] });
  return true;
}

/** Team-league standings: matches won, then games won, then point difference. */
export function squadStandings(nights: LeagueNight[], squads: Squad[], f: LeagueFormat): StandingRow[] {
  const rows = new Map<string, StandingRow>(
    squads.map((s) => [s.id, { userId: s.id, name: s.name, nights: 0, played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, gamesWon: 0, gamesLost: 0 }]),
  );
  for (const n of nights)
    for (const m of matchResults(n)) {
      const ra = rows.get(m.a);
      const rb = rows.get(m.b);
      for (const [row, mine, theirs, me] of [
        [ra, 0, 1, m.a],
        [rb, 1, 0, m.b],
      ] as const) {
        if (!row) continue;
        row.gamesWon! += m.games[mine];
        row.gamesLost! += m.games[theirs];
        row.pointsFor += m.points[mine];
        row.pointsAgainst += m.points[theirs];
        if (m.games[0] + m.games[1] > 0) row.nights++;
        if (!m.winner) continue;
        row.played++;
        if (m.winner === me) row.wins++;
        else row.losses++;
      }
    }
  const pct = (r: StandingRow) => (r.played ? r.wins / r.played : 0);
  return [...rows.values()].sort(
    (x, y) =>
      (f.rankBy === "winPct" ? pct(y) - pct(x) : 0) ||
      y.wins - x.wins ||
      y.gamesWon! - y.gamesLost! - (x.gamesWon! - x.gamesLost!) ||
      y.pointsFor - y.pointsAgainst - (x.pointsFor - x.pointsAgainst) ||
      x.name.localeCompare(y.name),
  );
}
