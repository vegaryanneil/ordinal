// Weekly leagues. A league is a season of sessions (say, 8 Tuesdays), at any
// time of day. The code calls a session a "night"; people never see that word.
// Each night the organizer checks in who showed up, and Ordinal builds
// rotating-partner doubles rounds: new partners and opponents as much as
// possible, with sit-outs shared fairly. Every game a player wins counts
// toward the season standings.

import type { LeagueFormat, MatchSlot } from "./leagueFormats";
import type { Flyer, Sponsor } from "./media";

export type LeagueStatus = "open" | "closed";
export type NightStatus = "planned" | "live" | "done";

export interface LeagueGame {
  court: number;
  a: string[];
  b: string[];
  /** Points for side a and side b; null = not played yet, or not confirmed yet. Only this counts. */
  score: [number, number] | null;
  /** A score a player entered that still needs a second person's OK. */
  pending?: PendingScore | null;
  /**
   * Which side gets first choice to serve or receive. "wait": their Round 1 scores
   * aren't in yet. Worked out when a league is read (firstChoice.ts), never stored.
   */
  first?: "a" | "b" | "wait";
  /** Team leagues: which teams' match this game belongs to, and which game of the match it is. */
  match?: { a: string; b: string; slot: MatchSlot };
}

export interface PendingScore {
  score: [number, number];
  /** Who entered it. */
  by: string;
  at: number;
}

/** A game with a score, confirmed or not: its players are settled. */
export const isScored = (g: Pick<LeagueGame, "score" | "pending">) => !!g.score || !!g.pending;

/** Who can confirm a waiting score: an organizer, or anyone in the match except whoever entered it. */
export const canConfirm = (g: Pick<LeagueGame, "a" | "b" | "pending">, userId: string | undefined, organizer: boolean) =>
  !!g.pending && !!userId && (organizer || (g.pending.by !== userId && [...g.a, ...g.b].includes(userId)));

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

/** A team in a team league. */
export interface Squad {
  id: string;
  name: string;
  players: string[];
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
  /** Team leagues: wins/losses count matches, and these count the games inside them. */
  gamesWon?: number;
  gamesLost?: number;
}

export interface LeagueSummary {
  id: string;
  name: string;
  venue: string;
  city: string;
  state: string;
  /** "Tuesdays & Thursdays · 06:30 PM", built from days, time and period. */
  schedule: string;
  /** Days it plays, 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** "06:30" (12-hour clock), or "" for an old league that never set one. */
  time: string;
  period: Period | "";
  format: LeagueFormat;
  startsOn: string;
  weeks: number;
  players: number;
  maxPlayers: number;
  status: LeagueStatus;
  /** Next night still to play, or null when the season is over. */
  nextNight: string | null;
  joined: boolean;
  /** League games change players' ORS. On unless an organizer turns it off. */
  countsForOrs: boolean;
  /** Season fee per player, in cents. 0 = free. */
  feeCents: number;
  flyer: Flyer | null;
}

/** due = still to pay; waived = the organizer lets them play free. */
export type LeagueFeeStatus = "due" | "paid" | "waived";

/** The fee, as the player looking at the league sees it. */
export interface LeagueFeeView {
  /** null = nothing to pay (a free league, or not on the roster). */
  mine: LeagueFeeStatus | null;
  /** Paying by card: ready, waiting on the club's Stripe setup, not run by a club, or off for the whole site. */
  online: "ready" | "setup" | "noClub" | "off";
  /** Ordinal's service fee, added if this player pays online. */
  serviceFeeCents: number;
  club: string | null;
  /** Leaving now gives the fee back. */
  refundOnLeave: boolean;
}

/** Who has paid; organizers only. */
export interface LeagueFeeAdmin {
  players: Record<string, { status: LeagueFeeStatus; paidCents: number; method: "card" | "organizer" | null }>;
  /** Paid, then left without a refund. */
  departed: { userId: string; name: string; paidCents: number; method: "card" | "organizer" }[];
  /** Paid and not refunded. */
  collectedCents: number;
  refundedCents: number;
  /** Ordinal's service fees from online payments, paid by players on top. */
  ordinalFeesCents: number;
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
  /** The format's name, e.g. "Ladder". */
  format: string;
}

/** What an invite link shows before you join: no roster. */
export interface LeagueInvite {
  id: string;
  name: string;
  venue: string;
  city: string;
  state: string;
  schedule: string;
  format: LeagueFormat;
  startsOn: string;
  weeks: number;
  players: number;
  maxPlayers: number;
  status: LeagueStatus;
  nextNight: string | null;
  joined: boolean;
  /** Season fee per player, in cents. 0 = free. */
  feeCents: number;
  /** Ordinal's service fee, added when paying online; 0 if players can't. */
  serviceFeeCents: number;
  /** Runs the league: no need to join, just open it. */
  canManage: boolean;
  flyer: Flyer | null;
  sponsors: Sponsor[];
}

export interface LeagueDetail extends LeagueSummary {
  sponsors: Sponsor[];
  /** The join code for the share link (/leagues/join/<code>); organizers only. */
  inviteCode: string | null;
  /** Fixed partners: the pairs, each two user ids. */
  teams: string[][];
  /** Team leagues: the named teams and their players. */
  squads: Squad[];
  /** Ladder leagues: everyone in ladder order, top first. */
  ladder: string[] | null;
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
  fee: LeagueFeeView;
  /** null unless the viewer runs the league. */
  fees: LeagueFeeAdmin | null;
}

export interface NewLeagueInput {
  name: string;
  venue: string;
  city: string;
  state: string;
  days: number[];
  /** HH:MM on a 12-hour clock. */
  time: string;
  period: Period;
  format: LeagueFormat;
  startsOn: string;
  weeks: number;
  courts: number;
  roundsPerNight: number;
  gamesTo: number;
  maxPlayers: number;
  club?: string;
  /** On when left out. */
  countsForOrs?: boolean;
  /** Season fee per player, in cents. Free when left out. */
  feeCents?: number;
}

export const LEAGUE_LIMITS = { weeks: [1, 26], courts: [1, 40], roundsPerNight: [1, 15], gamesTo: [5, 21], maxPlayers: [4, 200] } as const;

/** A season fee is free (0) or $1 to $1,000. */
export const LEAGUE_FEE = { min: 100, max: 100_000 } as const;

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
  if (perRound < 1) throw new Error("A league session needs at least 4 players and 1 court.");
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
export function checkScore(score: unknown, gamesTo: number, winBy?: 1 | 2): [number, number] | null {
  if (score === null) return null;
  if (!Array.isArray(score) || score.length !== 2 || !score.every((n) => Number.isInteger(n) && n >= 0 && n <= 99))
    throw new Error("Enter both scores as whole numbers.");
  const [a, b] = score as [number, number];
  if (a === b) throw new Error("A game can't end in a tie.");
  const [hi, lo] = a > b ? [a, b] : [b, a];
  if (hi < gamesTo) throw new Error(`Games go to ${gamesTo}. Enter the final score.`);
  if (winBy === 1 && hi !== gamesTo) throw new Error(`Games end at ${gamesTo} in this league (no win by 2). Check the score.`);
  if (winBy === 2) {
    if (hi - lo < 2) throw new Error(`Games are won by 2. ${hi}–${lo} isn't a finished game.`);
    if (hi > gamesTo && hi - lo !== 2) throw new Error(`Past ${gamesTo}, a game ends as soon as one side is 2 ahead. Check the score.`);
  }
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

export type Period = "AM" | "PM";

/** Index = day number (0 = Sunday). */
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
/** The order days are shown in: Monday first. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const dayOf = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};
export const weekdayOf = dayOf;

/** Days sorted Monday-first, without repeats or junk. */
export function cleanDays(days: unknown): number[] {
  if (!Array.isArray(days)) return [];
  const set = new Set(days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6));
  return WEEK_ORDER.filter((d) => set.has(d));
}

/** "6:30" or "06:30" → "06:30"; null unless it's a real time on a 12-hour clock. */
export function normalizeTime(s: string): string | null {
  const m = /^\s*(\d{1,2}):([0-5]\d)\s*$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  if (h < 1 || h > 12) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/** "Tuesdays & Thursdays · 06:30 PM" */
export function scheduleLabel(days: number[], time: string, period: string): string {
  const d = cleanDays(days);
  const names = d.map((x) => `${WEEKDAYS[x]}s`);
  const when = d.length === 7 ? "Every day" : names.length > 1 ? `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}` : (names[0] ?? "");
  return [when, time && period ? `${time} ${period}` : ""].filter(Boolean).join(" · ");
}

/**
 * Every night of the season: each chosen day, for `weeks` weeks from `startsOn`
 * (which should itself be one of the days). With no days, one night a week.
 */
export function nightDates(startsOn: string, weeks: number, days: number[] = []): string[] {
  const [y, m, d] = startsOn.split("-").map(Number);
  const at = (i: number) => new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
  if (!days.length) return Array.from({ length: weeks }, (_, i) => at(7 * i));
  const out: string[] = [];
  for (let i = 0; i < weeks * 7; i++) if (days.includes(dayOf(at(i)))) out.push(at(i));
  return out;
}

/** Which week of the season a night falls in (1-based). */
export function weekOf(startsOn: string, date: string): number {
  return Math.floor((Date.parse(date) - Date.parse(startsOn)) / (7 * 86_400_000)) + 1;
}

/** "Tue, Jan 6" for a YYYY-MM-DD date. */
export function nightLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}
