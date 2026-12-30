// Weekly league nights: a season of nights where players rotate partners.
// The schedule and standings logic lives in src/shared/league.ts; this file
// stores leagues and checks who may do what.
//
// Who runs a league: whoever created it, the site owner, and (for a club's
// league) the club's admins and directors.
//
// Leagues are private. Only its players and organizers can open a league. Players
// join through the share link an organizer sends (/leagues/join/<code>), or an
// organizer adds them by account email. Everyone can see a short "happening now"
// list of leagues in season (name, city, week, player count), never who's in them.

import { createHash, randomBytes } from "node:crypto";
import { stateTimeZone } from "../src/shared/address";
import { dayInZone } from "../src/shared/dates";
import type { Express, Request, Response } from "express";
import type { PublicUser } from "../src/shared/api";
import {
  type ActiveLeague,
  canConfirm,
  checkScore,
  isScored,
  LEAGUE_FEE,
  LEAGUE_LIMITS,
  cleanDays,
  nightDates,
  nightLabel,
  normalizeTime,
  scheduleLabel,
  WEEKDAYS,
  weekdayOf,
  weekOf,
  scheduleNight,
  standings,
  type LeagueDetail,
  type LeagueGame,
  type LeagueInvite,
  type Squad,
  type LeagueNight,
  type LeagueRound,
  type LeagueStatus,
  type LeagueSummary,
  type NewLeagueInput,
  type NightStatus,
} from "../src/shared/league";
import type { Flyer, Sponsor } from "../src/shared/media";
import { withFirstChoice } from "../src/shared/firstChoice";
import { byName, shortNames, sortIds } from "../src/shared/names";
import { canCreateInSomeClub, clubForNewTournament, clubRolesOf } from "./clubs";
import { tx, type DB } from "./db";
import { emails, sendQuietly, type Mailer } from "./mail";
import {
  checkFormat,
  DEFAULT_FORMAT,
  FORMATS,
  addDreambreakers,
  DREAMBREAKER_TO,
  ladderNight,
  ladderOrder,
  matchResults,
  squadStandings,
  teamNight,
  minPlayers,
  parseFormat,
  playersNeeded,
  rematchTeams,
  sideSize,
  rankStandings,
  riverFirstRound,
  riverNextRound,
  splitNextRound,
  isRiverKind,
  scheduleUnits,
  teamStandings,
  type LeagueFormat,
} from "../src/shared/leagueFormats";
import { HttpError, siteRoleOf } from "./tournaments";
import { checkoutLeague, deleteBlocker, feeAdmin, feeStatus, feeView, markLeaguePaid, refundLeagueFee, refundsOpen, setWaived, settleDeparture } from "./leagueFees";
import type { PaymentProvider } from "./payments";

export const MAX_LEAGUES_PER_USER = 20;

export interface LeagueRow {
  id: string;
  name: string;
  venue: string;
  city: string;
  state: string;
  schedule: string;
  days: string;
  time: string;
  period: string;
  starts_on: string;
  weeks: number;
  courts: number;
  rounds_per_night: number;
  games_to: number;
  max_players: number;
  status: LeagueStatus;
  club_id: string | null;
  created_by: string;
  created_at: number;
  invite_code: string;
  format_json: string;
  teams_json: string;
  squads_json: string;
  counts_for_ors: number;
  fee_cents: number;
  flyer_json: string;
  sponsors_json: string;
}

interface NightRow {
  league_id: string;
  week: number;
  date: string;
  status: NightStatus;
  present_json: string;
  rounds_json: string;
}

export function migrateLeagues(db: DB) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS leagues (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      venue TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT '',
      schedule TEXT NOT NULL DEFAULT '',
      starts_on TEXT NOT NULL,
      weeks INTEGER NOT NULL,
      courts INTEGER NOT NULL,
      rounds_per_night INTEGER NOT NULL,
      games_to INTEGER NOT NULL,
      max_players INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      club_id TEXT,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS league_players (
      league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (league_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS league_nights (
      league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
      week INTEGER NOT NULL,
      date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'planned',
      present_json TEXT NOT NULL DEFAULT '[]',
      rounds_json TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY (league_id, week)
    );
  `);
  // Leagues made before they went private get a share link now.
  const cols = (db.prepare("PRAGMA table_info(leagues)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("invite_code")) db.exec("ALTER TABLE leagues ADD COLUMN invite_code TEXT");
  for (const { id } of db.prepare("SELECT id FROM leagues WHERE invite_code IS NULL").all() as { id: string }[])
    db.prepare("UPDATE leagues SET invite_code = ? WHERE id = ?").run(newCode(), id);
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS leagues_invite_code ON leagues (invite_code)");
  // Formats: every league before them was a rotating-partner round robin.
  if (!cols.includes("format_json")) {
    db.exec("ALTER TABLE leagues ADD COLUMN format_json TEXT NOT NULL DEFAULT ''");
    db.exec("ALTER TABLE leagues ADD COLUMN teams_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!cols.includes("squads_json")) db.exec("ALTER TABLE leagues ADD COLUMN squads_json TEXT NOT NULL DEFAULT '[]'");
  // League games count toward ORS unless an organizer turns it off.
  if (!cols.includes("counts_for_ors")) db.exec("ALTER TABLE leagues ADD COLUMN counts_for_ors INTEGER NOT NULL DEFAULT 1");
  // The flyer and sponsors; their files are in league_uploads (server/leagueMedia.ts).
  if (!cols.includes("flyer_json")) {
    db.exec("ALTER TABLE leagues ADD COLUMN flyer_json TEXT NOT NULL DEFAULT ''");
    db.exec("ALTER TABLE leagues ADD COLUMN sponsors_json TEXT NOT NULL DEFAULT '[]'");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS league_uploads (
      id TEXT PRIMARY KEY,
      league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,                            -- flyer | logo
      mime TEXT NOT NULL,
      bytes BLOB NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS league_uploads_league ON league_uploads(league_id, kind);
  `);
  // Season fee per player (0 = free), and players the organizer lets in free.
  if (!cols.includes("fee_cents")) {
    db.exec("ALTER TABLE leagues ADD COLUMN fee_cents INTEGER NOT NULL DEFAULT 0");
    db.exec("ALTER TABLE league_players ADD COLUMN fee_waived INTEGER NOT NULL DEFAULT 0");
  }
  // Day and time used to be one free-text box. Leagues from then play on the weekday
  // of their first night, at the time written in the box if there was one.
  if (!cols.includes("days")) {
    db.exec("ALTER TABLE leagues ADD COLUMN days TEXT NOT NULL DEFAULT ''");
    db.exec("ALTER TABLE leagues ADD COLUMN time TEXT NOT NULL DEFAULT ''");
    db.exec("ALTER TABLE leagues ADD COLUMN period TEXT NOT NULL DEFAULT ''");
    for (const l of db.prepare("SELECT id, schedule, starts_on FROM leagues").all() as { id: string; schedule: string; starts_on: string }[]) {
      const m = /(\d{1,2}:\d{2})\s*([ap])\.?m/i.exec(l.schedule);
      const time = m ? normalizeTime(m[1]) : null;
      const period = m ? (m[2].toLowerCase() === "a" ? "AM" : "PM") : "";
      const days = [weekdayOf(l.starts_on)];
      db.prepare("UPDATE leagues SET days = ?, time = ?, period = ?, schedule = ? WHERE id = ?").run(
        days.join(","),
        time ?? "",
        time ? period : "",
        scheduleLabel(days, time ?? "", time ? period : ""),
        l.id,
      );
    }
  }
}

/** Long enough that a share link can't be guessed. */
const newCode = () => randomBytes(12).toString("base64url");

// ---- Reading -----------------------------------------------------------------

export function league(db: DB, id: string): LeagueRow {
  const l = db.prepare("SELECT * FROM leagues WHERE id = ?").get(id) as LeagueRow | undefined;
  if (!l) throw new HttpError(404, "League not found.");
  return l;
}

function nightsOf(db: DB, id: string): LeagueNight[] {
  return (db.prepare("SELECT * FROM league_nights WHERE league_id = ? ORDER BY week").all(id) as unknown as NightRow[]).map((n) => ({
    week: n.week,
    date: n.date,
    status: n.status,
    present: JSON.parse(n.present_json),
    rounds: JSON.parse(n.rounds_json),
  }));
}

const userName = (db: DB, id: string) => (db.prepare("SELECT name FROM users WHERE id = ?").get(id) as { name: string } | undefined)?.name ?? "Player";

export function canManage(db: DB, l: LeagueRow, userId: string | undefined): boolean {
  if (!userId) return false;
  if (siteRoleOf(db, userId) === "owner") return true;
  if (!l.club_id) return l.created_by === userId;
  // A club's league is run by the club's directors, so whoever made it stops running it if they leave.
  return clubRolesOf(db, l.club_id, userId).includes("director");
}

export function mustManage(db: DB, l: LeagueRow, user: PublicUser | null | undefined) {
  if (!canManage(db, l, user?.id)) throw new HttpError(403, "Only the league's organizers can do that.");
}

export const isMember = (db: DB, leagueId: string, userId: string | undefined) =>
  !!userId && !!db.prepare("SELECT 1 FROM league_players WHERE league_id = ? AND user_id = ?").get(leagueId, userId);

/** A league's players and organizers can open it. Anyone else gets the same answer as for a league that doesn't exist. */
function mustSee(db: DB, l: LeagueRow, userId: string | undefined) {
  if (!isMember(db, l.id, userId) && !canManage(db, l, userId)) throw new HttpError(404, "This league is private. Ask its organizer for the invite link.");
}

function byCode(db: DB, code: string): LeagueRow {
  const l = typeof code === "string" && code ? (db.prepare("SELECT * FROM leagues WHERE invite_code = ?").get(code) as LeagueRow | undefined) : undefined;
  if (!l) throw new HttpError(404, "This invite link doesn't work. It may have been replaced; ask the organizer for a new one.");
  return l;
}

export const flyerOf = (l: Pick<LeagueRow, "flyer_json">): Flyer | null => (l.flyer_json ? (JSON.parse(l.flyer_json) as Flyer) : null);
export const sponsorsOf = (l: Pick<LeagueRow, "sponsors_json">): Sponsor[] => JSON.parse(l.sponsors_json || "[]") as Sponsor[];

function summary(db: DB, l: LeagueRow, userId: string | undefined, today: string): LeagueSummary {
  const players = (db.prepare("SELECT COUNT(*) AS n FROM league_players WHERE league_id = ?").get(l.id) as { n: number }).n;
  const next = db.prepare("SELECT date FROM league_nights WHERE league_id = ? AND status != 'done' AND date >= ? ORDER BY week LIMIT 1").get(l.id, today) as
    | { date: string }
    | undefined;
  return {
    id: l.id,
    name: l.name,
    venue: l.venue,
    city: l.city,
    state: l.state,
    schedule: l.schedule,
    days: daysOf(l),
    time: l.time,
    period: l.period === "AM" || l.period === "PM" ? l.period : "",
    format: formatOf(l),
    startsOn: l.starts_on,
    weeks: l.weeks,
    players,
    maxPlayers: l.max_players,
    status: l.status,
    nextNight: next?.date ?? null,
    joined: isMember(db, l.id, userId),
    countsForOrs: !!l.counts_for_ors,
    feeCents: l.fee_cents,
    flyer: flyerOf(l),
  };
}

/** Today where the league plays (the server runs on UTC). */
export const todayFor = (l: { state: string }, now = Date.now()) => dayInZone(now, stateTimeZone(l.state));

export function listLeagues(db: DB, user: PublicUser | null | undefined, now = Date.now()) {
  const all = db.prepare("SELECT * FROM leagues ORDER BY starts_on DESC, created_at DESC").all() as unknown as LeagueRow[];
  const out = all.map((l) => ({ row: l, s: summary(db, l, user?.id, todayFor(l, now)), mine: false }));
  for (const o of out) o.mine = o.s.joined || canManage(db, o.row, user?.id);
  // In season: the first night has come and there are nights still to play (or one is on now).
  const active: ActiveLeague[] = out
    .map(({ row, s, mine }) => {
      const today = todayFor(row, now);
      const live = !!db.prepare("SELECT 1 FROM league_nights WHERE league_id = ? AND status = 'live'").get(row.id);
      const inSeason = live || (row.starts_on <= today && s.nextNight !== null);
      if (!inSeason) return null;
      const current = db
        .prepare("SELECT date FROM league_nights WHERE league_id = ? AND (status = 'live' OR (status != 'done' AND date >= ?)) ORDER BY status = 'live' DESC, week LIMIT 1")
        .get(row.id, today) as { date: string } | undefined;
      const week = current ? Math.min(row.weeks, Math.max(1, weekOf(row.starts_on, current.date))) : row.weeks;
      return {
        id: mine ? row.id : null,
        name: row.name,
        city: row.city,
        state: row.state,
        schedule: row.schedule,
        week,
        weeks: row.weeks,
        players: s.players,
        live,
        format: FORMATS[formatOf(row).kind].name,
      };
    })
    .filter((a): a is ActiveLeague => a !== null)
    .sort((a, b) => Number(b.live) - Number(a.live) || b.players - a.players);
  return {
    mine: out.filter((o) => o.mine).map(({ s }) => s),
    active,
    canCreate: !!user && (siteRoleOf(db, user.id) === "owner" || siteRoleOf(db, user.id) === "director" || canCreateInSomeClub(db, user.id)),
  };
}

/** What an invite link shows: the league's basics, no roster. */
export function invitePreview(db: DB, code: string, user: PublicUser | null | undefined, now = Date.now(), provider: PaymentProvider | null = null, platformFeeCents = 0): LeagueInvite {
  const l = byCode(db, code);
  const s = summary(db, l, user?.id, todayFor(l, now));
  return {
    id: l.id,
    name: l.name,
    venue: l.venue,
    city: l.city,
    state: l.state,
    schedule: l.schedule,
    format: formatOf(l),
    startsOn: l.starts_on,
    weeks: l.weeks,
    players: s.players,
    maxPlayers: l.max_players,
    status: l.status,
    nextNight: s.nextNight,
    joined: s.joined,
    feeCents: l.fee_cents,
    serviceFeeCents: feeView(db, l, user?.id, provider, todayFor(l, now), platformFeeCents).serviceFeeCents,
    canManage: canManage(db, l, user?.id),
    flyer: s.flyer,
    sponsors: sponsorsOf(l),
  };
}

/** The names a league shows: everyone in it now, plus anyone who played, checked in, scored or paid and then left. */
function leagueNames(db: DB, id: string, nights = nightsOf(db, id), also: string[] = []): Record<string, string> {
  const ids = new Set([
    ...joinOrder(db, id),
    ...nights.flatMap((n) => [...n.present, ...n.rounds.flatMap((r) => r.games.flatMap((g) => [...g.a, ...g.b, ...(g.pending ? [g.pending.by] : [])]))]),
    ...also,
  ]);
  return shortNames(Object.fromEntries([...ids].map((p) => [p, userName(db, p)])));
}
/** One player's name as the league shows it, for messages. */
const nameIn = (db: DB, id: string, p: string) => leagueNames(db, id, undefined, [p])[p];

export function leagueDetail(db: DB, id: string, user: PublicUser | null | undefined, now = Date.now(), provider: PaymentProvider | null = null, platformFeeCents = 0): LeagueDetail {
  const l = league(db, id);
  mustSee(db, l, user?.id);
  const nights = nightsOf(db, id);
  const fees = canManage(db, l, user?.id) ? feeAdmin(db, l) : null;
  const names = leagueNames(db, id, nights, fees?.departed.map((d) => d.userId));
  const roster = sortIds(names, joinOrder(db, id)).map((userId) => ({ userId, name: names[userId] }));
  const format = formatOf(l);
  const teams = teamsOf(l)
    .map((t) => sortIds(names, t))
    .sort((x, y) => byName(names[x[0]], names[y[0]]));
  const squads = squadsOf(l).map((s) => ({ ...s, players: sortIds(names, s.players) }));
  const ladder = format.kind === "ladder" ? ladderOrder(joinOrder(db, id), nights).filter((p) => roster.some((r) => r.userId === p)) : null;
  const rows = standings(nights, names);
  return {
    ...summary(db, l, user?.id, todayFor(l, now)),
    inviteCode: canManage(db, l, user?.id) ? l.invite_code : null,
    sponsors: sponsorsOf(l),
    teams,
    squads,
    ladder,
    courts: l.courts,
    roundsPerNight: l.rounds_per_night,
    gamesTo: l.games_to,
    canManage: canManage(db, l, user?.id),
    roster,
    names,
    nights: withFirstChoice(nights, (seed) => createHash("sha256").update(`${id}|${seed}`).digest()[0] < 128),
    fee: feeView(db, l, user?.id, provider, todayFor(l, now), platformFeeCents),
    fees: fees && { ...fees, departed: fees.departed.map((d) => ({ ...d, name: names[d.userId] })) },
    standings:
      format.kind === "team"
        ? squadStandings(nights, squads, format)
        : rankStandings(format.kind === "fixed" ? teamStandings(rows, teams, names) : rows, format, ladder ?? undefined),
  };
}

// ---- Organizer actions ---------------------------------------------------------

const text = (v: unknown, label: string, max: number, required = false) => {
  const s = typeof v === "string" ? v.trim() : "";
  if (required && !s) throw new HttpError(400, `${label} is required.`);
  if (s.length > max) throw new HttpError(400, `${label} is too long (${max} characters at most).`);
  return s;
};
const int = (v: unknown, label: string, [min, max]: readonly [number, number]) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new HttpError(400, `${label} must be ${min}–${max}.`);
  return v;
};

/** 0 is free; anything else has to be a sensible price. */
const feeInput = (v: unknown) => {
  if (v === 0) return 0;
  if (typeof v !== "number" || !Number.isInteger(v) || v < LEAGUE_FEE.min || v > LEAGUE_FEE.max)
    throw new HttpError(400, `The season fee must be $${LEAGUE_FEE.min / 100} to $${(LEAGUE_FEE.max / 100).toLocaleString("en-US")}, or 0 for a free league.`);
  return v;
};

const formatOf = (l: Pick<LeagueRow, "format_json">): LeagueFormat => {
  try {
    return parseFormat(l.format_json ? JSON.parse(l.format_json) : DEFAULT_FORMAT);
  } catch {
    return DEFAULT_FORMAT;
  }
};
const teamsOf = (l: Pick<LeagueRow, "teams_json">): string[][] => {
  try {
    const t = JSON.parse(l.teams_json || "[]");
    return Array.isArray(t) ? t.filter((x) => Array.isArray(x) && x.length === 2 && x.every((y) => typeof y === "string")) : [];
  } catch {
    return [];
  }
};
const squadsOf = (l: Pick<LeagueRow, "squads_json">): Squad[] => {
  try {
    const t = JSON.parse(l.squads_json || "[]");
    return Array.isArray(t) ? t.filter((s) => s && typeof s.id === "string" && typeof s.name === "string" && Array.isArray(s.players)) : [];
  } catch {
    return [];
  }
};
const joinOrder = (db: DB, id: string) =>
  (db.prepare("SELECT user_id FROM league_players WHERE league_id = ? ORDER BY joined_at, rowid").all(id) as { user_id: string }[]).map((r) => r.user_id);

/** Wraps a format check's message as a 400. */
function formatInput(raw: unknown): LeagueFormat {
  try {
    return checkFormat(raw);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "Pick a league format.");
  }
}

const daysOf = (l: Pick<LeagueRow, "days" | "starts_on">) => {
  const d = cleanDays(l.days.split(",").filter(Boolean).map(Number));
  return d.length ? d : [weekdayOf(l.starts_on)];
};

function checkDays(v: unknown): number[] {
  const d = cleanDays(v);
  if (!d.length) throw new HttpError(400, "Pick at least one day the league plays.");
  return d;
}
function checkTime(time: unknown, period: unknown): { time: string; period: "AM" | "PM" } {
  const t = typeof time === "string" ? normalizeTime(time) : null;
  if (!t) throw new HttpError(400, "Enter the start time as HH:MM on a 12-hour clock, like 06:30.");
  if (period !== "AM" && period !== "PM") throw new HttpError(400, "Pick AM or PM for the start time.");
  return { time: t, period };
}
/** The first night has to land on one of the league's days. */
function checkStart(startsOn: string, days: number[]) {
  if (!days.includes(weekdayOf(startsOn)))
    throw new HttpError(
      400,
      `The first session is a ${WEEKDAYS[weekdayOf(startsOn)]}, but the league plays on ${days.map((d) => WEEKDAYS[d]).join(", ")}. Pick a first session on one of those days.`,
    );
}

function checkLeagueInput(raw: unknown): NewLeagueInput {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const startsOn = text(r.startsOn, "Start date", 10, true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || Number.isNaN(Date.parse(startsOn))) throw new HttpError(400, "Pick the date of the first session.");
  const days = checkDays(r.days);
  checkStart(startsOn, days);
  return {
    name: text(r.name, "League name", 80, true),
    venue: text(r.venue, "Venue", 80),
    city: text(r.city, "City", 60),
    state: text(r.state, "State", 30),
    days,
    ...checkTime(r.time, r.period),
    format: r.format === undefined ? DEFAULT_FORMAT : formatInput(r.format),
    startsOn,
    weeks: int(r.weeks, "Weeks", LEAGUE_LIMITS.weeks),
    courts: int(r.courts, "Courts", LEAGUE_LIMITS.courts),
    roundsPerNight: int(r.roundsPerNight, "Rounds per session", LEAGUE_LIMITS.roundsPerNight),
    gamesTo: int(r.gamesTo, "Games to", LEAGUE_LIMITS.gamesTo),
    maxPlayers: int(r.maxPlayers, "Player limit", LEAGUE_LIMITS.maxPlayers),
    countsForOrs: r.countsForOrs !== false,
    feeCents: r.feeCents === undefined ? 0 : feeInput(r.feeCents),
  };
}

export function createLeague(db: DB, user: PublicUser, raw: unknown, now = Date.now()): { id: string } {
  const clubSlug = raw && typeof raw === "object" ? (raw as { club?: unknown }).club : undefined;
  const clubId = clubSlug ? clubForNewTournament(db, user.id, clubSlug) : null;
  const sr = siteRoleOf(db, user.id);
  if (!clubId && sr !== "owner" && sr !== "director")
    throw new HttpError(403, canCreateInSomeClub(db, user.id) ? "Pick which of your clubs runs this league." : "Apply to be a Tournament Director first. Once you're approved, you can create leagues for your club.");
  const input = checkLeagueInput(raw);
  // New leagues need every detail; ones from before this can still be edited with gaps.
  if (!input.venue) throw new HttpError(400, "Add the venue.");
  if (!input.city) throw new HttpError(400, "Add the city.");
  if (!input.state) throw new HttpError(400, "Choose the state.");
  const mine = (db.prepare("SELECT COUNT(*) AS n FROM leagues WHERE created_by = ?").get(user.id) as { n: number }).n;
  if (mine >= MAX_LEAGUES_PER_USER) throw new HttpError(429, `You can create up to ${MAX_LEAGUES_PER_USER} leagues.`);
  const slug = input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 30);
  const id = `${slug || "league"}-${randomBytes(3).toString("hex")}`;
  tx(db, () => {
    db.prepare(
      `INSERT INTO leagues (id, name, venue, city, state, schedule, days, time, period, starts_on, weeks, courts, rounds_per_night, games_to, max_players, status, club_id, created_by, created_at, invite_code, format_json, counts_for_ors, fee_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.name,
      input.venue,
      input.city,
      input.state,
      scheduleLabel(input.days, input.time, input.period),
      input.days.join(","),
      input.time,
      input.period,
      input.startsOn,
      input.weeks,
      input.courts,
      input.roundsPerNight,
      input.gamesTo,
      input.maxPlayers,
      clubId,
      user.id,
      now,
      newCode(),
      JSON.stringify(input.format),
      input.countsForOrs ? 1 : 0,
      input.feeCents ?? 0,
    );
    nightDates(input.startsOn, input.weeks, input.days).forEach((date, i) => db.prepare("INSERT INTO league_nights (league_id, week, date) VALUES (?, ?, ?)").run(id, i + 1, date));
  });
  return { id };
}

const dateOk = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/**
 * Organizers change anything about the league. Nights already played (or on now)
 * keep their dates; the rest follow the new first night and season length.
 */
export function updateLeague(db: DB, id: string, user: PublicUser, raw: unknown) {
  const l = league(db, id);
  mustManage(db, l, user);
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const has = (k: string) => r[k] !== undefined;
  const next = { ...l };
  if (has("name")) next.name = text(r.name, "League name", 80, true);
  if (has("venue")) next.venue = text(r.venue, "Venue", 80);
  if (has("city")) next.city = text(r.city, "City", 60);
  if (has("state")) next.state = text(r.state, "State", 30);
  if (has("days")) next.days = checkDays(r.days).join(",");
  if (has("time") || has("period")) Object.assign(next, checkTime(r.time ?? l.time, r.period ?? l.period));
  if (has("countsForOrs")) next.counts_for_ors = r.countsForOrs === false ? 0 : 1;
  if (has("feeCents")) next.fee_cents = feeInput(r.feeCents);
  if (has("status")) {
    if (r.status !== "open" && r.status !== "closed") throw new HttpError(400, "Status must be open or closed.");
    next.status = r.status;
  }
  if (has("startsOn")) {
    next.starts_on = text(r.startsOn, "First session", 10, true);
    if (!dateOk(next.starts_on)) throw new HttpError(400, "Pick the date of the first session.");
  }
  const days = daysOf(next);
  if (next.starts_on !== l.starts_on || next.days !== l.days) checkStart(next.starts_on, days);
  next.schedule = scheduleLabel(days, next.time, next.period);
  if (has("weeks")) next.weeks = int(r.weeks, "Weeks", LEAGUE_LIMITS.weeks);
  if (has("courts")) next.courts = int(r.courts, "Courts", LEAGUE_LIMITS.courts);
  if (has("roundsPerNight")) next.rounds_per_night = int(r.roundsPerNight, "Rounds per session", LEAGUE_LIMITS.roundsPerNight);
  if (has("maxPlayers")) {
    next.max_players = int(r.maxPlayers, "Player limit", LEAGUE_LIMITS.maxPlayers);
    const n = (db.prepare("SELECT COUNT(*) AS n FROM league_players WHERE league_id = ?").get(id) as { n: number }).n;
    if (next.max_players < n) throw new HttpError(400, `${n} players have already joined, so the limit can't be lower than ${n}.`);
  }
  const nights = nightsOf(db, id);
  const scored = nights.some((n) => hasScores(n.rounds));
  const was = formatOf(l);
  if (has("format")) {
    const f = formatInput(r.format);
    if (f.kind !== was.kind && nights.some((n) => n.status !== "planned"))
      throw new HttpError(400, "Sessions have already been played in this format, so it can't change this season.");
    if (scored && (f.scoring !== was.scoring || f.winBy !== was.winBy)) throw new HttpError(400, "Scores are already in, so the scoring rules can't change this season.");
    next.format_json = JSON.stringify(f);
  }
  if (has("gamesTo")) {
    next.games_to = int(r.gamesTo, "Games to", LEAGUE_LIMITS.gamesTo);
    if (next.games_to !== l.games_to && nights.some((n) => hasScores(n.rounds))) throw new HttpError(400, "Scores are already in, so the game length can't change this season.");
  }
  const reschedule = next.starts_on !== l.starts_on || next.weeks !== l.weeks || next.days !== l.days;
  const dates = nightDates(next.starts_on, next.weeks, days);
  const lastStarted = Math.max(0, ...nights.filter((n) => n.status !== "planned").map((n) => n.week));
  if (reschedule && dates.length < lastStarted)
    throw new HttpError(400, `${lastStarted} sessions have already been played, so the new schedule needs at least ${lastStarted} sessions (it has ${dates.length}).`);
  tx(db, () => {
    db.prepare(
      "UPDATE leagues SET name = ?, venue = ?, city = ?, state = ?, schedule = ?, days = ?, time = ?, period = ?, status = ?, starts_on = ?, weeks = ?, courts = ?, rounds_per_night = ?, games_to = ?, max_players = ?, format_json = ?, counts_for_ors = ?, fee_cents = ? WHERE id = ?",
    ).run(next.name, next.venue, next.city, next.state, next.schedule, next.days, next.time, next.period, next.status, next.starts_on, next.weeks, next.courts, next.rounds_per_night, next.games_to, next.max_players, next.format_json, next.counts_for_ors, next.fee_cents, id);
    if (!reschedule) return;
    const byWeek = new Map(nights.map((n) => [n.week, n]));
    dates.forEach((date, i) => {
      const n = byWeek.get(i + 1);
      if (!n) db.prepare("INSERT INTO league_nights (league_id, week, date) VALUES (?, ?, ?)").run(id, i + 1, date);
      else if (n.status === "planned") db.prepare("UPDATE league_nights SET date = ? WHERE league_id = ? AND week = ?").run(date, id, i + 1);
    });
    db.prepare("DELETE FROM league_nights WHERE league_id = ? AND week > ? AND status = 'planned'").run(id, dates.length);
  });
}

/** Moves one night that hasn't started (a rainout, a holiday). */
export function moveNight(db: DB, id: string, week: number, user: PublicUser, date: unknown) {
  const l = league(db, id);
  mustManage(db, l, user);
  const n = night(db, id, week);
  if (n.status !== "planned") throw new HttpError(400, "This session has already started, so its date can't change.");
  const d = typeof date === "string" ? date.trim() : "";
  if (!dateOk(d)) throw new HttpError(400, "Pick a date for this session.");
  db.prepare("UPDATE league_nights SET date = ? WHERE league_id = ? AND week = ?").run(d, id, week);
}

/** A new share link; the old one stops working (if it got passed around too far). */
export function resetInvite(db: DB, id: string, user: PublicUser) {
  const l = league(db, id);
  mustManage(db, l, user);
  const code = newCode();
  db.prepare("UPDATE leagues SET invite_code = ? WHERE id = ?").run(code, id);
  return { inviteCode: code };
}

export function deleteLeague(db: DB, id: string, user: PublicUser) {
  const l = league(db, id);
  mustManage(db, l, user);
  const blocker = deleteBlocker(db, id, todayFor(l));
  if (blocker) throw new HttpError(409, blocker);
  db.prepare("DELETE FROM leagues WHERE id = ?").run(id);
}

function addToRoster(db: DB, l: LeagueRow, userId: string, now: number) {
  if (db.prepare("SELECT 1 FROM league_players WHERE league_id = ? AND user_id = ?").get(l.id, userId)) throw new HttpError(400, "Already in this league.");
  const n = (db.prepare("SELECT COUNT(*) AS n FROM league_players WHERE league_id = ?").get(l.id) as { n: number }).n;
  if (n >= l.max_players) throw new HttpError(400, `This league is full (${l.max_players} players).`);
  db.prepare("INSERT INTO league_players (league_id, user_id, joined_at) VALUES (?, ?, ?)").run(l.id, userId, now);
}

/** Joining takes the league's share link: there's no other way in for players. */
export function joinByCode(db: DB, code: string, user: PublicUser, now = Date.now()) {
  const l = byCode(db, code);
  if (l.status !== "open") throw new HttpError(400, "This league isn't taking new players right now. Ask the organizer.");
  addToRoster(db, l, user.id, now);
  return l;
}

/** The "you're in" email: what, when, where, and the link back. */
function welcomeEmail(db: DB, l: LeagueRow, userId: string, url: string, addedBy: string | null) {
  const u = db.prepare("SELECT email, name FROM users WHERE id = ?").get(userId) as { email: string; name: string } | undefined;
  if (!u) return null;
  const first = db.prepare("SELECT date FROM league_nights WHERE league_id = ? AND status != 'done' ORDER BY week LIMIT 1").get(l.id) as { date: string } | undefined;
  return emails.leagueJoined(u.email, {
    name: u.name.split(" ")[0],
    league: l.name,
    addedBy,
    when: l.schedule,
    where: [l.venue, [l.city, l.state].filter(Boolean).join(", ")].filter(Boolean).join(", "),
    firstNight: first ? nightLabel(first.date) : null,
    weeks: l.weeks,
    format: FORMATS[formatOf(l).kind].name,
    feeCents: feeStatus(db, l, userId) === "due" ? l.fee_cents : 0,
    url,
  });
}

/** Leaving keeps your past games (and standings); you just won't be checked in again. */
/** Someone leaving breaks up their fixed-partner team. */
function dropFromTeams(db: DB, l: LeagueRow, userId: string) {
  const teams = teamsOf(l).filter((t) => !t.includes(userId));
  const squads = squadsOf(l).map((s) => ({ ...s, players: s.players.filter((p) => p !== userId) }));
  db.prepare("UPDATE leagues SET teams_json = ?, squads_json = ? WHERE id = ?").run(JSON.stringify(teams), JSON.stringify(squads), l.id);
}

export const MAX_SQUAD = 12;

/** Team leagues: the organizer names the teams and puts players on them. */
export function setSquads(db: DB, id: string, user: PublicUser, raw: unknown) {
  const l = league(db, id);
  mustManage(db, l, user);
  const roster = new Set(joinOrder(db, id));
  if (!Array.isArray(raw)) throw new HttpError(400, "Send the list of teams.");
  if (raw.length > 64) throw new HttpError(400, "A league can have up to 64 teams.");
  const seen = new Set<string>();
  const names = new Set<string>();
  const squads: Squad[] = raw.map((s) => {
    const r = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
    const name = text(r.name, "Team name", 40, true);
    if (names.has(name.toLowerCase())) throw new HttpError(400, `Two teams are called ${name}. Give each team its own name.`);
    names.add(name.toLowerCase());
    const players = Array.isArray(r.players) ? r.players : [];
    if (players.length > MAX_SQUAD) throw new HttpError(400, `A team can have up to ${MAX_SQUAD} players.`);
    for (const p of players) {
      if (typeof p !== "string" || !roster.has(p)) throw new HttpError(400, "Teams can only have players from the league's roster.");
      if (seen.has(p)) throw new HttpError(400, `${nameIn(db, id, p)} is on two teams. A player can only be on one team.`);
      seen.add(p);
    }
    const sid = typeof r.id === "string" && /^[\w-]{1,40}$/.test(r.id) ? r.id : `t-${randomBytes(4).toString("hex")}`;
    return { id: sid, name, players: players as string[] };
  });
  // Teams that have played keep their id, so their results stay with them.
  db.prepare("UPDATE leagues SET squads_json = ? WHERE id = ?").run(JSON.stringify(squads), id);
}

/** Team leagues: the organizer changes who plays a game, before it's scored. */
export function setLineup(db: DB, id: string, week: number, round: number, game: number, user: PublicUser, raw: unknown) {
  const l = league(db, id);
  mustManage(db, l, user);
  const n = night(db, id, week);
  const g = n.rounds[round]?.games[game];
  if (!g?.match) throw new HttpError(404, "That game isn't part of a team match.");
  if (isScored(g)) throw new HttpError(400, "This game has a score. Clear it before changing who played.");
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const squads = squadsOf(l);
  const size = g.match.slot === "singles" ? 1 : g.match.slot === "dreambreaker" ? null : 2;
  const side = (v: unknown, teamId: string) => {
    const team = squads.find((s) => s.id === teamId);
    if (!Array.isArray(v) || !v.every((p) => typeof p === "string" && team?.players.includes(p))) throw new HttpError(400, `Pick players from ${team?.name ?? "the team"}.`);
    const ids = [...new Set(v as string[])];
    if (size !== null && ids.length !== size) throw new HttpError(400, `${size === 1 ? "Singles is one player" : "Doubles is two players"} a side.`);
    if (size === null && (ids.length < 1 || ids.length > 4)) throw new HttpError(400, "A DreamBreaker side is 1 to 4 players.");
    return ids;
  };
  g.a = side(r.a, g.match.a);
  g.b = side(r.b, g.match.b);
  // Someone who came late is checked in by being put in a game.
  for (const p of [...g.a, ...g.b]) if (!n.present.includes(p)) n.present.push(p);
  saveNight(db, id, n);
}

/** Takes them off the roster; the fee comes back if the first night hasn't started. */
export async function leaveLeague(db: DB, id: string, user: PublicUser, provider: PaymentProvider | null = null) {
  const l = league(db, id);
  if (!isMember(db, id, user.id)) return { refundedCents: 0, error: null };
  const refund = refundsOpen(db, id, todayFor(l));
  db.prepare("DELETE FROM league_players WHERE league_id = ? AND user_id = ?").run(id, user.id);
  dropFromTeams(db, l, user.id);
  return settleDeparture(db, id, user.id, refund, provider);
}

/** Fixed partners: the organizer sets the pairs. Each player is on one team at most. */
export function setTeams(db: DB, id: string, user: PublicUser, raw: unknown) {
  const l = league(db, id);
  mustManage(db, l, user);
  const roster = new Set(joinOrder(db, id));
  if (!Array.isArray(raw)) throw new HttpError(400, "Send the teams as pairs of players.");
  const seen = new Set<string>();
  const teams = raw.map((t) => {
    if (!Array.isArray(t) || t.length !== 2 || !t.every((p) => typeof p === "string" && roster.has(p))) throw new HttpError(400, "Each team is two players from the roster.");
    if (t[0] === t[1]) throw new HttpError(400, "A team needs two different players.");
    for (const p of t) {
      if (seen.has(p)) throw new HttpError(400, "A player can only be on one team.");
      seen.add(p);
    }
    return [t[0], t[1]] as string[];
  });
  db.prepare("UPDATE leagues SET teams_json = ? WHERE id = ?").run(JSON.stringify(teams), id);
}

export function addPlayer(db: DB, id: string, user: PublicUser, email: unknown, now = Date.now()) {
  const l = league(db, id);
  mustManage(db, l, user);
  const e = typeof email === "string" ? email.trim().toLowerCase() : "";
  const u = db.prepare("SELECT id FROM users WHERE lower(email) = ?").get(e) as { id: string } | undefined;
  if (!u) throw new HttpError(404, "No Ordinal account uses that email. Ask them to sign up, then add them.");
  addToRoster(db, l, u.id, now);
  return { name: nameIn(db, id, u.id), userId: u.id, league: l };
}

export async function removePlayer(db: DB, id: string, user: PublicUser, userId: string, refund = false, provider: PaymentProvider | null = null) {
  const l = league(db, id);
  mustManage(db, l, user);
  db.prepare("DELETE FROM league_players WHERE league_id = ? AND user_id = ?").run(id, userId);
  dropFromTeams(db, l, userId);
  return settleDeparture(db, id, userId, refund, provider);
}

/** The organizer settles one player's fee: took cash, lets them play free, or gives it back. */
export async function settleFee(db: DB, id: string, user: PublicUser, userId: string, action: unknown, provider: PaymentProvider | null) {
  const l = league(db, id);
  mustManage(db, l, user);
  if (action === "markPaid") return { orderId: await markLeaguePaid(db, l, userId) };
  if (action === "waive" || action === "unwaive") return void setWaived(db, l, userId, action === "waive");
  if (action !== "refund") throw new HttpError(400, "Unknown action.");
  const out = await refundLeagueFee(db, id, userId, provider);
  if (out.error) throw new HttpError(502, out.refundedCents ? `The season fee was refunded, but not everything: ${out.error}` : `The refund didn't go through: ${out.error}`);
  if (!out.refundedCents) throw new HttpError(400, "There's no payment to refund for that player.");
  return { refundedCents: out.refundedCents };
}

function night(db: DB, id: string, week: number): LeagueNight {
  const n = nightsOf(db, id).find((x) => x.week === week);
  if (!n) throw new HttpError(404, "That session isn't on the schedule.");
  return n;
}

const saveNight = (db: DB, id: string, n: LeagueNight) =>
  db.prepare("UPDATE league_nights SET status = ?, present_json = ?, rounds_json = ? WHERE league_id = ? AND week = ?").run(
    n.status,
    JSON.stringify(n.present),
    JSON.stringify(n.rounds),
    id,
    n.week,
  );

const hasScores = (rounds: LeagueRound[]) => rounds.some((r) => r.games.some(isScored));

/** Checks in who's here and builds the night's rounds. Can be redone until a score is entered. */
export function startNight(db: DB, id: string, week: number, user: PublicUser, present: unknown, rand: () => number = Math.random) {
  const l = league(db, id);
  mustManage(db, l, user);
  const n = night(db, id, week);
  if (hasScores(n.rounds)) throw new HttpError(400, "Scores are in for this session, so its rounds can't be changed.");
  const roster = new Set((db.prepare("SELECT user_id FROM league_players WHERE league_id = ?").all(id) as { user_id: string }[]).map((r) => r.user_id));
  if (!Array.isArray(present) || !present.every((p) => typeof p === "string" && roster.has(p))) throw new HttpError(400, "Check in players from the league's roster.");
  const here = [...new Set(present as string[])];
  const f = formatOf(l);
  if (f.kind !== "team" && here.length < minPlayers(f.kind)) throw new HttpError(400, `Check in at least ${minPlayers(f.kind)} players.`);
  let rounds: LeagueRound[];
  try {
    if (f.kind === "singles") rounds = scheduleUnits(here.map((p) => [p]), l.courts, l.rounds_per_night, rand);
    else if (f.kind === "team") rounds = teamNight(squadsOf(l), here, f.match, l.courts, nightsOf(db, id).filter((x) => x.week !== week));
    else if (f.kind === "fixed") {
      const teams = teamsOf(l);
      const lone = here.filter((p) => !teams.some((t) => t.includes(p) && t.every((x) => here.includes(x))));
      if (lone.length) throw new Error(`${sortIds(leagueNames(db, id), lone).map((p) => nameIn(db, id, p)).join(", ")} ${lone.length === 1 ? "isn't" : "aren't"} checked in with a partner. Check in whole teams, or pair players on the Players tab.`);
      rounds = scheduleUnits(teams.filter((t) => t.every((x) => here.includes(x))), l.courts, l.rounds_per_night, rand);
    } else if (isRiverKind(f.kind)) rounds = [riverFirstRound(here, l.courts, rand)];
    else if (f.kind === "ladder") {
      const order = ladderOrder(joinOrder(db, id), nightsOf(db, id)).filter((p) => here.includes(p));
      rounds = ladderNight(order, l.courts);
    } else rounds = scheduleNight(here, l.courts, l.rounds_per_night, rand);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "Couldn't build the rounds.");
  }
  saveNight(db, id, { ...n, status: "live", present: here, rounds });
}

/** Up and down the river: once every score in the last round is confirmed, the next round is built from it. */
function advanceRiver(l: LeagueRow, n: LeagueNight) {
  const last = n.rounds[n.rounds.length - 1];
  if (!last || n.rounds.length >= l.rounds_per_night || !last.games.every((x) => x.score)) return;
  n.rounds.push((formatOf(l).kind === "split" ? splitNextRound : riverNextRound)(last, n.rounds.slice(0, -1)));
}

/** Reads a typed score against the league's rules (null clears it). */
function readScore(l: LeagueRow, g: LeagueGame, score: unknown): [number, number] | null {
  try {
    return g.match?.slot === "dreambreaker" ? checkScore(score, DREAMBREAKER_TO, 2) : checkScore(score, l.games_to, formatOf(l).winBy);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "Invalid score.");
  }
}

/** Makes a score final (or clears it), then updates whatever depends on it. */
function applyScore(l: LeagueRow, n: LeagueNight, round: number, game: number, score: [number, number] | null) {
  const f = formatOf(l);
  const g = n.rounds[round].games[game];
  // A typo fix that leaves the same winner doesn't move anyone, so later river rounds stand.
  const sameWinner = !!g.score && !!score && g.score[0] > g.score[1] === score[0] > score[1];
  const river = isRiverKind(f.kind) && !sameWinner;
  // Up and down the river: later rounds were built from this one's results.
  if (river && hasScores(n.rounds.slice(round + 1)))
    throw new HttpError(400, "Later rounds already have scores, and this result decided who moved where. Clear the later scores first.");
  g.score = score;
  delete g.pending;
  if (f.kind === "team" && f.match.dreambreaker) {
    // A fixed score can untie a match: drop its DreamBreaker if nobody has scored it yet.
    const results = matchResults({ rounds: n.rounds.map((r) => ({ ...r, games: r.games.filter((x) => x.match?.slot !== "dreambreaker") })) });
    for (const r of n.rounds)
      r.games = r.games.filter((x) => {
        if (x.match?.slot !== "dreambreaker" || isScored(x)) return true;
        const m = results.find((y) => y.a === x.match!.a && y.b === x.match!.b && y.court === x.court);
        return !!m && m.done && m.games[0] === m.games[1];
      });
    n.rounds = n.rounds.filter((r) => r.games.length);
    addDreambreakers(n, squadsOf(l));
  }
  if (river) {
    // Rebuild what comes after this round from the (new) results.
    n.rounds = n.rounds.slice(0, round + 1);
    advanceRiver(l, n);
  }
}

/** Finds a game, and checks the page that asked was showing the same match-up (organizers can change it). */
function gameAt(n: LeagueNight, round: number, game: number, seen: unknown): LeagueGame {
  const g = n.rounds[round]?.games[game];
  if (!g) throw new HttpError(404, "That game isn't on the schedule.");
  const sides = (ids: unknown[]) => [ids.slice(0, g.a.length).sort(), ids.slice(g.a.length).sort()].join("|");
  if (Array.isArray(seen) && sides(seen) !== sides([...g.a, ...g.b])) throw new HttpError(409, "The organizer just changed this match-up. Check who's playing, then try again.");
  return g;
}

/**
 * Enters or clears a score. An organizer's counts right away. Any checked-in
 * player can enter one too, but it waits until someone else confirms it: another
 * player in the match, or an organizer.
 */
export function setScore(db: DB, id: string, week: number, round: number, game: number, user: PublicUser, raw: unknown, now = Date.now()): { confirmed: boolean } {
  const l = league(db, id);
  mustSee(db, l, user.id);
  const n = night(db, id, week);
  const body = (raw && typeof raw === "object" ? raw : {}) as { score?: unknown; players?: unknown };
  const g = gameAt(n, round, game, body.players);
  const score = readScore(l, g, body.score);
  let confirmed = false;
  if (canManage(db, l, user.id)) {
    applyScore(l, n, round, game, score);
    confirmed = !!score;
  } else {
    const inMatch = [...g.a, ...g.b].includes(user.id);
    if (!inMatch && !n.present.includes(user.id)) throw new HttpError(403, "Only players checked in today can enter scores.");
    if (n.status === "done") throw new HttpError(400, "This session is finished. Ask an organizer to fix a score.");
    if (g.score) throw new HttpError(400, "This score is confirmed. Ask an organizer to fix it.");
    if (!score) {
      if (g.pending && g.pending.by !== user.id && !inMatch) throw new HttpError(403, "Only the players in this match, or whoever entered the score, can clear it.");
      delete g.pending;
    } else if (g.pending && g.pending.score.join() === score.join() && canConfirm(g, user.id, false)) {
      // Both sides typed the same score: that's a yes.
      applyScore(l, n, round, game, score);
      confirmed = true;
    } else if (!g.pending || g.pending.by === user.id || inMatch) g.pending = { score, by: user.id, at: now };
    else throw new HttpError(400, "A score is already waiting for the players in this match to confirm.");
  }
  saveNight(db, id, n);
  return { confirmed };
}

/** The second yes that makes a player's score count. `score` is the one they were shown, in case it just changed. */
export function confirmScore(db: DB, id: string, week: number, round: number, game: number, user: PublicUser, raw: unknown) {
  const l = league(db, id);
  mustSee(db, l, user.id);
  const n = night(db, id, week);
  const body = (raw && typeof raw === "object" ? raw : {}) as { score?: unknown; players?: unknown };
  const g = gameAt(n, round, game, body.players);
  if (g.score) throw new HttpError(409, "This score is already confirmed.");
  if (!g.pending) throw new HttpError(409, "There's no score to confirm. It may have been cleared.");
  if (!canConfirm(g, user.id, canManage(db, l, user.id)))
    throw new HttpError(403, g.pending.by === user.id ? "You entered this score, so someone else in the match has to confirm it." : "Only a player in this match or an organizer can confirm its score.");
  if (!Array.isArray(body.score) || body.score.join() !== g.pending.score.join()) throw new HttpError(409, "This score just changed. Check it again before you confirm.");
  applyScore(l, n, round, game, g.pending.score);
  saveNight(db, id, n);
}

/** Organizers: confirm every waiting score on a night at once. */
export function confirmAll(db: DB, id: string, week: number, user: PublicUser): { count: number } {
  const l = league(db, id);
  mustManage(db, l, user);
  const n = night(db, id, week);
  let count = 0;
  for (let ri = 0; ri < n.rounds.length; ri++)
    for (let gi = 0; gi < (n.rounds[ri]?.games.length ?? 0); gi++) {
      const p = n.rounds[ri].games[gi].pending;
      if (!p) continue;
      applyScore(l, n, ri, gi, p.score);
      count++;
    }
  saveNight(db, id, n);
  return { count };
}

// ---- Changing match-ups by hand --------------------------------------------------

/** A night whose match-ups the organizer can change. */
function editableNight(db: DB, l: LeagueRow, week: number, user: PublicUser): LeagueNight {
  mustManage(db, l, user);
  const n = night(db, l.id, week);
  if (n.status === "planned") throw new HttpError(400, "Start the session first. Then you can change its match-ups.");
  if (n.status === "done") throw new HttpError(400, "This session is finished. Reopen it to change its match-ups.");
  return n;
}

const courtInput = (l: LeagueRow, v: unknown, used: Set<number>) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > l.courts) throw new HttpError(400, `Pick a court from 1 to ${l.courts}. You can add courts in Edit league.`);
  if (used.has(v)) throw new HttpError(400, `Two games are on Court ${v}. Give each game its own court.`);
  used.add(v);
  return v;
};

/**
 * Sets one round's games by hand: who plays whom, and on which court. `round`
 * one past the end adds a round. Games with a score keep their players. Picking
 * someone who isn't checked in checks them in.
 */
export function setRound(db: DB, id: string, week: number, round: number, user: PublicUser, raw: unknown) {
  const l = league(db, id);
  const n = editableNight(db, l, week, user);
  const f = formatOf(l);
  if (f.kind === "team") throw new HttpError(400, "In a team league, change which teams meet instead.");
  const river = isRiverKind(f.kind);
  if (!Number.isInteger(round) || round < 0 || round > n.rounds.length) throw new HttpError(404, "That round isn't on the schedule.");
  if (river && round !== n.rounds.length - 1) throw new HttpError(400, "In this format each round is built from the last one's results, so you can only change the latest round.");
  if (round >= LEAGUE_LIMITS.roundsPerNight[1]) throw new HttpError(400, `A session can have up to ${LEAGUE_LIMITS.roundsPerNight[1]} rounds.`);
  if (!Array.isArray(raw) || !raw.length) throw new HttpError(400, "A round needs at least one game.");
  if (raw.length > l.courts) throw new HttpError(400, `This league has ${l.courts} court${l.courts === 1 ? "" : "s"}, so a round can have up to ${l.courts} game${l.courts === 1 ? "" : "s"}.`);

  const old = n.rounds[round]?.games ?? [];
  const known = new Set([...joinOrder(db, id), ...n.present]);
  const teams = new Set(teamsOf(l).map((t) => [...t].sort().join()));
  const size = sideSize(f.kind);
  const courts = new Set<number>();
  const playing = new Set<string>();
  const from = new Set<number>();
  const key = (side: unknown) => (Array.isArray(side) ? [...side].sort().join() : "");
  const games = raw.map((x): LeagueGame => {
    const r = (x && typeof x === "object" ? x : {}) as { from?: unknown; court?: unknown; a?: unknown; b?: unknown };
    const court = courtInput(l, r.court, courts);
    const prev = typeof r.from === "number" ? old[r.from] : undefined;
    if (prev) {
      if (from.has(r.from as number)) throw new HttpError(400, "The same game is listed twice.");
      from.add(r.from as number);
    }
    const side = (v: unknown): string[] => {
      if (!Array.isArray(v) || v.length !== size || !v.every((p) => typeof p === "string" && known.has(p))) throw new HttpError(400, `Pick ${size === 1 ? "a player" : "two players"} for each side on Court ${court}.`);
      for (const p of v as string[]) {
        if (playing.has(p)) throw new HttpError(400, `${nameIn(db, id, p)} is in this round twice.`);
        playing.add(p);
      }
      if (f.kind === "fixed" && !teams.has(key(v)) && key(v) !== key(prev?.a) && key(v) !== key(prev?.b)) throw new HttpError(400, "Pick one of the league's teams for each side. You can change teams on the Players tab.");
      return [...(v as string[])];
    };
    const [a, b] = [side(r.a), side(r.b)];
    if (prev && isScored(prev)) {
      if (key(a) !== key(prev.a) || key(b) !== key(prev.b)) throw new HttpError(400, `The game on Court ${prev.court} has a score now. Clear it before changing who played.`);
      return { ...prev, court };
    }
    return { court, a, b, score: null };
  });
  const lost = old.find((g, i) => isScored(g) && !from.has(i));
  if (lost) throw new HttpError(400, `The game on Court ${lost.court} has a score. Clear it before removing the game.`);

  for (const p of playing) if (!n.present.includes(p)) n.present.push(p);
  n.rounds[round] = { games: games.sort((x, y) => x.court - y.court), byes: [] };
  // Who sits out follows from who plays. Rounds already finished stay as they were.
  n.rounds.forEach((r, i) => {
    if (i !== round && (river || r.games.every((g) => g.score))) return;
    const on = new Set(r.games.flatMap((g) => [...g.a, ...g.b]));
    r.byes = n.present.filter((p) => !on.has(p));
  });
  if (river) advanceRiver(l, n);
  saveNight(db, id, n);
}

/** Takes a round off the night, if none of it has been scored. */
export function removeRound(db: DB, id: string, week: number, round: number, user: PublicUser) {
  const l = league(db, id);
  const n = editableNight(db, l, week, user);
  const kind = formatOf(l).kind;
  if (kind === "team" || isRiverKind(kind)) throw new HttpError(400, "Rounds can't be removed in this format.");
  if (!n.rounds[round]) throw new HttpError(404, "That round isn't on the schedule.");
  if (n.rounds.length === 1) throw new HttpError(400, "A session needs at least one round.");
  if (hasScores([n.rounds[round]])) throw new HttpError(400, "This round has scores. Clear them before removing it.");
  n.rounds.splice(round, 1);
  saveNight(db, id, n);
}

/** Team leagues: which teams meet tonight, and on which court. Matches with a score stay. */
export function setMatches(db: DB, id: string, week: number, user: PublicUser, raw: unknown) {
  const l = league(db, id);
  const n = editableNight(db, l, week, user);
  const f = formatOf(l);
  if (f.kind !== "team") throw new HttpError(400, "Only team leagues have team matches.");
  if (!Array.isArray(raw) || !raw.length) throw new HttpError(400, "A session needs at least one match.");
  const squads = squadsOf(l);
  const need = playersNeeded(f.match);
  const courts = new Set<number>();
  const used = new Set<string>();
  const matches = raw.map((x) => {
    const r = (x && typeof x === "object" ? x : {}) as { court?: unknown; a?: unknown; b?: unknown };
    const court = courtInput(l, r.court, courts);
    const team = (v: unknown) => {
      const s = squads.find((t) => t.id === v);
      if (!s) throw new HttpError(400, `Pick two teams for Court ${court}.`);
      if (used.has(s.id)) throw new HttpError(400, `${s.name} is in two matches.`);
      used.add(s.id);
      return s.id;
    };
    return { court, a: team(r.a), b: team(r.b) };
  });
  const pair = (a: string, b: string) => [a, b].sort().join("|");
  const wanted = new Set(matches.map((m) => pair(m.a, m.b)));
  for (const r of n.rounds)
    for (const g of r.games)
      if (g.match && isScored(g) && !wanted.has(pair(g.match.a, g.match.b))) throw new HttpError(400, `The match on Court ${g.court} has scores. Clear them before changing its teams.`);
  // A team that wasn't checked in is checked in by being given a match.
  for (const s of squads.filter((t) => used.has(t.id))) {
    if (s.players.length < need) throw new HttpError(400, `${s.name} needs at least ${need} player${need === 1 ? "" : "s"}.`);
    if (s.players.filter((p) => n.present.includes(p)).length < need) for (const p of s.players) if (!n.present.includes(p)) n.present.push(p);
  }
  n.rounds = rematchTeams(n, matches, squads, f.match);
  saveNight(db, id, n);
}

export function setNightStatus(db: DB, id: string, week: number, user: PublicUser, status: unknown) {
  const l = league(db, id);
  mustManage(db, l, user);
  const n = night(db, id, week);
  if (status === "done") {
    if (!n.rounds.length) throw new HttpError(400, "Start the session before finishing it.");
  } else if (status === "planned") {
    if (hasScores(n.rounds)) throw new HttpError(400, "Scores are in for this session. Clear them first.");
    n.rounds = [];
    n.present = [];
  } else if (status !== "live") throw new HttpError(400, "Unknown session status.");
  saveNight(db, id, { ...n, status: status as NightStatus });
}

// ---- Routes --------------------------------------------------------------------

type Req = Request & { user?: PublicUser | null };

/** One scored league game for ORS: from a league that counts toward ORS, one or two players a side. */
export interface LeagueRatedGame {
  leagueId: string;
  league: string;
  week: number;
  round: number;
  game: number;
  /** Noon UTC on the night, plus a little per round and game so they replay in the order played. */
  at: number;
  a: string[];
  b: string[];
  score: [number, number];
}

/** Every game that should count toward ORS, from leagues that haven't turned it off. */
export function leagueGamesForRatings(db: DB): LeagueRatedGame[] {
  const out: LeagueRatedGame[] = [];
  // Ratings are first worked out at start-up, before the league tables may exist.
  const cols = (db.prepare("PRAGMA table_info(leagues)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("counts_for_ors")) return out;
  const leagues = db.prepare("SELECT id, name FROM leagues WHERE counts_for_ors = 1").all() as { id: string; name: string }[];
  for (const l of leagues) {
    for (const n of nightsOf(db, l.id)) {
      const day = Date.parse(`${n.date}T12:00:00Z`);
      if (Number.isNaN(day)) continue;
      n.rounds.forEach((r, ri) =>
        r.games.forEach((g, gi) => {
          if (!g.score || g.score[0] + g.score[1] === 0) return;
          if (g.a.length !== g.b.length || g.a.length < 1 || g.a.length > 2) return; // 4-a-side dreambreakers aren't rated
          out.push({ leagueId: l.id, league: l.name, week: n.week, round: ri + 1, game: gi + 1, at: day + ri * 60_000 + gi * 1000, a: g.a, b: g.b, score: g.score });
        }),
      );
    }
  }
  return out;
}

export function mountLeagues(
  app: Express,
  db: DB,
  opts: {
    fail: (res: Response, e: unknown) => void;
    mail?: Mailer | null;
    publicUrl?: string;
    onChange?: () => void;
    payments?: PaymentProvider | null;
    platformFeeCents?: number;
    /** Emails the receipt for a paid order. */
    receipt?: (orderId: string, baseUrl: string) => void;
  },
) {
  const site = (req: Req) => opts.publicUrl ?? `${req.protocol}://${req.headers.host}`;
  const leagueUrl = (req: Req, l: LeagueRow) => `${site(req)}/leagues/${encodeURIComponent(l.id)}`;
  const provider = opts.payments ?? null;
  migrateLeagues(db);
  const run = (fn: (req: Req) => unknown, needUser = true) => async (req: Req, res: Response) => {
    if (needUser && !req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    try {
      res.json({ ok: true, ...(((await fn(req)) as object) ?? {}) });
      if (req.method !== "GET") opts.onChange?.(); // scores or the ORS setting may have changed
    } catch (e) {
      opts.fail(res, e);
    }
  };
  const id = (req: Req) => String(req.params.id);
  const week = (req: Req) => Number(req.params.week);

  app.get("/api/leagues", run((req) => listLeagues(db, req.user), false));
  app.post("/api/leagues", run((req) => createLeague(db, req.user!, req.body)));
  // Invite links: before /:id so "invite" isn't read as a league id.
  app.get("/api/leagues/invite/:code", run((req) => ({ invite: invitePreview(db, String(req.params.code), req.user, Date.now(), provider, opts.platformFeeCents) }), false));
  app.post(
    "/api/leagues/invite/:code/join",
    run((req) => {
      const l = joinByCode(db, String(req.params.code), req.user!);
      sendQuietly(opts.mail ?? null, welcomeEmail(db, l, req.user!.id, leagueUrl(req, l), null));
      return { id: l.id };
    }),
  );
  app.get("/api/leagues/:id", run((req) => ({ league: leagueDetail(db, id(req), req.user, Date.now(), provider, opts.platformFeeCents) }), false));
  app.patch("/api/leagues/:id", run((req) => updateLeague(db, id(req), req.user!, req.body)));
  app.delete("/api/leagues/:id", run((req) => deleteLeague(db, id(req), req.user!)));
  app.post("/api/leagues/:id/invite/reset", run((req) => resetInvite(db, id(req), req.user!)));
  app.put("/api/leagues/:id/squads", run((req) => setSquads(db, id(req), req.user!, req.body?.squads)));
  app.put(
    "/api/leagues/:id/nights/:week/rounds/:round/games/:game/lineup",
    run((req) => setLineup(db, id(req), week(req), Number(req.params.round), Number(req.params.game), req.user!, req.body)),
  );
  app.put("/api/leagues/:id/teams", run((req) => setTeams(db, id(req), req.user!, req.body?.teams)));
  app.put("/api/leagues/:id/nights/:week/date", run((req) => moveNight(db, id(req), week(req), req.user!, req.body?.date)));
  app.post("/api/leagues/:id/leave", run((req) => leaveLeague(db, id(req), req.user!, provider)));
  app.post(
    "/api/leagues/:id/players",
    run((req) => {
      const { name, userId, league: l } = addPlayer(db, id(req), req.user!, req.body?.email);
      sendQuietly(opts.mail ?? null, welcomeEmail(db, l, userId, leagueUrl(req, l), req.user!.name));
      return { name };
    }),
  );
  app.delete("/api/leagues/:id/players/:userId", run((req) => removePlayer(db, id(req), req.user!, String(req.params.userId), req.body?.refund === true, provider)));
  app.post(
    "/api/leagues/:id/checkout",
    run((req) => {
      const l = league(db, id(req));
      mustSee(db, l, req.user!.id);
      return checkoutLeague(db, l, req.user!, provider, site(req), opts.platformFeeCents ?? 0);
    }),
  );
  app.post(
    "/api/leagues/:id/players/:userId/fee",
    run(async (req) => {
      const out = await settleFee(db, id(req), req.user!, String(req.params.userId), req.body?.action, provider);
      if (out && "orderId" in out) opts.receipt?.(out.orderId!, site(req));
      return out;
    }),
  );
  app.post("/api/leagues/:id/nights/:week/start", run((req) => startNight(db, id(req), week(req), req.user!, req.body?.present)));
  app.put("/api/leagues/:id/nights/:week/status", run((req) => setNightStatus(db, id(req), week(req), req.user!, req.body?.status)));
  app.put(
    "/api/leagues/:id/nights/:week/rounds/:round/games/:game",
    run((req) => setScore(db, id(req), week(req), Number(req.params.round), Number(req.params.game), req.user!, req.body)),
  );
  app.post(
    "/api/leagues/:id/nights/:week/rounds/:round/games/:game/confirm",
    run((req) => confirmScore(db, id(req), week(req), Number(req.params.round), Number(req.params.game), req.user!, req.body)),
  );
  app.post("/api/leagues/:id/nights/:week/confirm-all", run((req) => confirmAll(db, id(req), week(req), req.user!)));
  app.put("/api/leagues/:id/nights/:week/rounds/:round", run((req) => setRound(db, id(req), week(req), Number(req.params.round), req.user!, req.body?.games)));
  app.delete("/api/leagues/:id/nights/:week/rounds/:round", run((req) => removeRound(db, id(req), week(req), Number(req.params.round), req.user!)));
  app.put("/api/leagues/:id/nights/:week/matches", run((req) => setMatches(db, id(req), week(req), req.user!, req.body?.matches)));
}
