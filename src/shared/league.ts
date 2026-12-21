// Weekly league nights. A league is a season of nights (say, 8 Tuesdays).
// Each night the organizer checks in who showed up, and Ordinal builds
// rotating-partner doubles rounds: new partners and opponents as much as
// possible, with sit-outs shared fairly. Every game a player wins counts
// toward the season standings.

export type LeagueStatus = "open" | "closed";
export type NightStatus = "planned" | "live" | "done";

export interface LeagueGame {
  court: number;
  a: string[];
  b: string[];
  /** Points for side a and side b; null = not played yet. */
  score: [number, number] | null;
}

export interface LeagueRound {
  games: LeagueGame[];
  /** Sitting out this round. */
  byes: string[];
}

export interface LeagueNight {
  week: number;
  /** YYYY-MM-DD */
  date: string;
  status: NightStatus;
  present: string[];
  rounds: LeagueRound[];
}

export interface StandingRow {
  userId: string;
  name: string;
  nights: number;
  played: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
}

export interface LeagueSummary {
  id: string;
  name: string;
  venue: string;
  city: string;
  state: string;
  /** "Tuesdays 6:30 PM" */
  schedule: string;
  startsOn: string;
  weeks: number;
  players: number;
  maxPlayers: number;
  status: LeagueStatus;
  /** Next night still to play, or null when the season is over. */
  nextNight: string | null;
  joined: boolean;
}

/**
 * A league in season, for the public "happening now" list: enough to show
 * there's activity, never who's playing. id only when the viewer can open it.
 */
export interface ActiveLeague {
  id: string | null;
  name: string;
  city: string;
  state: string;
  schedule: string;
  /** Week of the season it's on (the next night still to play, or the one on now). */
  week: number;
  weeks: number;
  players: number;
  /** A night is being played right now. */
  live: boolean;
}

/** What an invite link shows before you join: no roster. */
export interface LeagueInvite {
  id: string;
  name: string;
  venue: string;
  city: string;
  state: string;
  schedule: string;
  startsOn: string;
  weeks: number;
  players: number;
  maxPlayers: number;
  status: LeagueStatus;
  nextNight: string | null;
  joined: boolean;
  /** Runs the league: no need to join, just open it. */
  canManage: boolean;
}

export interface LeagueDetail extends LeagueSummary {
  /** The join code for the share link (/leagues/join/<code>); organizers only. */
  inviteCode: string | null;
  courts: number;
  roundsPerNight: number;
  gamesTo: number;
  canManage: boolean;
  /** Roster, in join order. */
  roster: { userId: string; name: string }[];
  /** Names of everyone who appears in a game (including players who left). */
  names: Record<string, string>;
  nights: LeagueNight[];
  standings: StandingRow[];
}

export interface NewLeagueInput {
  name: string;
  venue: string;
  city: string;
  state: string;
  schedule: string;
  startsOn: string;
  weeks: number;
  courts: number;
  roundsPerNight: number;
  gamesTo: number;
  maxPlayers: number;
  club?: string;
}

export const LEAGUE_LIMITS = { weeks: [1, 26], courts: [1, 40], roundsPerNight: [1, 15], gamesTo: [5, 21], maxPlayers: [4, 200] } as const;

/** Small seeded random generator, so a night's schedule can be reproduced in tests. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);

function shuffle<T>(xs: T[], rand: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Rotating-partner doubles rounds for one night. Each round fills as many
 * courts as there are groups of four; the rest sit out, and whoever has sat
 * out least sits next. Partners and opponents are chosen to repeat as little
 * as possible (partners count far more than opponents).
 */
export function scheduleNight(players: string[], courts: number, rounds: number, rand: () => number = Math.random): LeagueRound[] {
  const perRound = Math.min(courts, Math.floor(players.length / 4));
  if (perRound < 1) throw new Error("A league night needs at least 4 players and 1 court.");
  const byes = new Map(players.map((p) => [p, 0]));
  const partners = new Map<string, number>();
  const opponents = new Map<string, number>();
  const out: LeagueRound[] = [];

  for (let r = 0; r < rounds; r++) {
    // Sit out the players with the fewest sit-outs so far (random among ties).
    const sitCount = players.length - perRound * 4;
    const order = shuffle(players, rand).sort((x, y) => byes.get(x)! - byes.get(y)!);
    const sitting = order.slice(0, sitCount);
    const playing = order.slice(sitCount);
    sitting.forEach((p) => byes.set(p, byes.get(p)! + 1));

    // Try many random groupings; keep the one with the fewest repeats.
    let best: { games: [string[], string[]][]; cost: number } | null = null;
    for (let attempt = 0; attempt < 300; attempt++) {
      const s = shuffle(playing, rand);
      const games: [string[], string[]][] = [];
      let cost = 0;
      for (let g = 0; g < perRound; g++) {
        const [p1, p2, p3, p4] = s.slice(g * 4, g * 4 + 4);
        // Of the three ways to split four players into two teams, take the cheapest.
        const options: [string[], string[]][] = [
          [[p1, p2], [p3, p4]],
          [[p1, p3], [p2, p4]],
          [[p1, p4], [p2, p3]],
        ];
        let pick = options[0];
        let pickCost = Infinity;
        for (const [a, b] of options) {
          const c =
            10 * ((partners.get(pairKey(a[0], a[1])) ?? 0) + (partners.get(pairKey(b[0], b[1])) ?? 0)) ** 2 +
            a.reduce((sum, x) => sum + b.reduce((s2, y) => s2 + (opponents.get(pairKey(x, y)) ?? 0), 0), 0);
          if (c < pickCost) [pick, pickCost] = [[a, b], c];
        }
        games.push(pick);
        cost += pickCost;
      }
      if (!best || cost < best.cost) best = { games, cost };
      if (cost === 0) break;
    }

    for (const [a, b] of best!.games) {
      partners.set(pairKey(a[0], a[1]), (partners.get(pairKey(a[0], a[1])) ?? 0) + 1);
      partners.set(pairKey(b[0], b[1]), (partners.get(pairKey(b[0], b[1])) ?? 0) + 1);
      for (const x of a) for (const y of b) opponents.set(pairKey(x, y), (opponents.get(pairKey(x, y)) ?? 0) + 1);
    }
    out.push({ games: best!.games.map(([a, b], i) => ({ court: i + 1, a, b, score: null })), byes: sitting });
  }
  return out;
}

/** Throws a readable message if this isn't a finished game's score. */
export function checkScore(score: unknown, gamesTo: number): [number, number] | null {
  if (score === null) return null;
  if (!Array.isArray(score) || score.length !== 2 || !score.every((n) => Number.isInteger(n) && n >= 0 && n <= 99))
    throw new Error("Enter both scores as whole numbers.");
  const [a, b] = score as [number, number];
  if (a === b) throw new Error("A game can't end in a tie.");
  if (Math.max(a, b) < gamesTo) throw new Error(`Games go to ${gamesTo}. Enter the final score.`);
  return [a, b];
}

/** Season standings: most wins first, then point difference, then points scored. */
export function standings(nights: LeagueNight[], names: Record<string, string>): StandingRow[] {
  const rows = new Map<string, StandingRow>();
  const row = (id: string) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = { userId: id, name: names[id] ?? "Player", nights: 0, played: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 }));
    return r;
  };
  for (const n of nights) {
    const played = new Set<string>();
    for (const round of n.rounds)
      for (const g of round.games) {
        if (!g.score) continue;
        const [sa, sb] = g.score;
        for (const [side, pf, pa] of [
          [g.a, sa, sb],
          [g.b, sb, sa],
        ] as const)
          for (const id of side) {
            const r = row(id);
            played.add(id);
            r.played++;
            r.pointsFor += pf;
            r.pointsAgainst += pa;
            if (pf > pa) r.wins++;
            else r.losses++;
          }
      }
    played.forEach((id) => row(id).nights++);
  }
  return [...rows.values()].sort(
    (x, y) => y.wins - x.wins || y.pointsFor - y.pointsAgainst - (x.pointsFor - x.pointsAgainst) || y.pointsFor - x.pointsFor || x.name.localeCompare(y.name),
  );
}

/** Dates of each week's night, starting on `startsOn`. */
export function nightDates(startsOn: string, weeks: number): string[] {
  const [y, m, d] = startsOn.split("-").map(Number);
  return Array.from({ length: weeks }, (_, i) => new Date(Date.UTC(y, m - 1, d + 7 * i)).toISOString().slice(0, 10));
}

/** "Tue, Jan 6" for a YYYY-MM-DD date. */
export function nightLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}
