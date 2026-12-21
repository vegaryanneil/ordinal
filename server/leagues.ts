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

import { randomBytes } from "node:crypto";
import type { Express, Request, Response } from "express";
import type { PublicUser } from "../src/shared/api";
import {
  type ActiveLeague,
  checkScore,
  LEAGUE_LIMITS,
  nightDates,
  nightLabel,
  scheduleNight,
  standings,
  type LeagueDetail,
  type LeagueInvite,
  type LeagueNight,
  type LeagueRound,
  type LeagueStatus,
  type LeagueSummary,
  type NewLeagueInput,
  type NightStatus,
} from "../src/shared/league";
import { canCreateInSomeClub, clubForNewTournament, clubRoleOf } from "./clubs";
import { tx, type DB } from "./db";
import { emails, sendQuietly, type Mailer } from "./mail";
import { HttpError, siteRoleOf } from "./tournaments";

export const MAX_LEAGUES_PER_USER = 20;

interface LeagueRow {
  id: string;
  name: string;
  venue: string;
  city: string;
  state: string;
  schedule: string;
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
}

/** Long enough that a share link can't be guessed. */
const newCode = () => randomBytes(12).toString("base64url");

// ---- Reading -----------------------------------------------------------------

function league(db: DB, id: string): LeagueRow {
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
  if (l.created_by === userId || siteRoleOf(db, userId) === "owner") return true;
  if (!l.club_id) return false;
  const role = clubRoleOf(db, l.club_id, userId);
  return role === "admin" || role === "director";
}

function mustManage(db: DB, l: LeagueRow, user: PublicUser | null | undefined) {
  if (!canManage(db, l, user?.id)) throw new HttpError(403, "Only the league's organizers can do that.");
}

const isMember = (db: DB, leagueId: string, userId: string | undefined) =>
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
    startsOn: l.starts_on,
    weeks: l.weeks,
    players,
    maxPlayers: l.max_players,
    status: l.status,
    nextNight: next?.date ?? null,
    joined: isMember(db, l.id, userId),
  };
}

export const todayIso = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

export function listLeagues(db: DB, user: PublicUser | null | undefined, now = Date.now()) {
  const today = todayIso(now);
  const all = db.prepare("SELECT * FROM leagues ORDER BY starts_on DESC, created_at DESC").all() as unknown as LeagueRow[];
  const out = all.map((l) => ({ row: l, s: summary(db, l, user?.id, today), mine: false }));
  for (const o of out) o.mine = o.s.joined || canManage(db, o.row, user?.id);
  // In season: the first night has come and there are nights still to play (or one is on now).
  const active: ActiveLeague[] = out
    .map(({ row, s, mine }) => {
      const live = !!db.prepare("SELECT 1 FROM league_nights WHERE league_id = ? AND status = 'live'").get(row.id);
      const inSeason = live || (row.starts_on <= today && s.nextNight !== null);
      if (!inSeason) return null;
      const current = db
        .prepare("SELECT week FROM league_nights WHERE league_id = ? AND (status = 'live' OR (status != 'done' AND date >= ?)) ORDER BY status = 'live' DESC, week LIMIT 1")
        .get(row.id, today) as { week: number } | undefined;
      return { id: mine ? row.id : null, name: row.name, city: row.city, state: row.state, schedule: row.schedule, week: current?.week ?? row.weeks, weeks: row.weeks, players: s.players, live };
    })
    .filter((a): a is ActiveLeague => a !== null)
    .sort((a, b) => Number(b.live) - Number(a.live) || b.players - a.players)
    .slice(0, 24);
  return {
    mine: out.filter((o) => o.mine).map(({ s }) => s),
    active,
    canCreate: !!user && (siteRoleOf(db, user.id) === "owner" || siteRoleOf(db, user.id) === "director" || canCreateInSomeClub(db, user.id)),
  };
}

/** What an invite link shows: the league's basics, no roster. */
export function invitePreview(db: DB, code: string, user: PublicUser | null | undefined, now = Date.now()): LeagueInvite {
  const l = byCode(db, code);
  const s = summary(db, l, user?.id, todayIso(now));
  return {
    id: l.id,
    name: l.name,
    venue: l.venue,
    city: l.city,
    state: l.state,
    schedule: l.schedule,
    startsOn: l.starts_on,
    weeks: l.weeks,
    players: s.players,
    maxPlayers: l.max_players,
    status: l.status,
    nextNight: s.nextNight,
    joined: s.joined,
    canManage: canManage(db, l, user?.id),
  };
}

export function leagueDetail(db: DB, id: string, user: PublicUser | null | undefined, now = Date.now()): LeagueDetail {
  const l = league(db, id);
  mustSee(db, l, user?.id);
  const roster = (db.prepare("SELECT user_id FROM league_players WHERE league_id = ? ORDER BY joined_at, rowid").all(id) as { user_id: string }[]).map((r) => ({
    userId: r.user_id,
    name: userName(db, r.user_id),
  }));
  const nights = nightsOf(db, id);
  const names: Record<string, string> = Object.fromEntries(roster.map((r) => [r.userId, r.name]));
  for (const n of nights) for (const r of n.rounds) for (const g of r.games) for (const p of [...g.a, ...g.b]) names[p] ??= userName(db, p);
  return {
    ...summary(db, l, user?.id, todayIso(now)),
    inviteCode: canManage(db, l, user?.id) ? l.invite_code : null,
    courts: l.courts,
    roundsPerNight: l.rounds_per_night,
    gamesTo: l.games_to,
    canManage: canManage(db, l, user?.id),
    roster,
    names,
    nights,
    standings: standings(nights, names),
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

function checkLeagueInput(raw: unknown): NewLeagueInput {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const startsOn = text(r.startsOn, "Start date", 10, true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || Number.isNaN(Date.parse(startsOn))) throw new HttpError(400, "Pick the date of the first night.");
  return {
    name: text(r.name, "League name", 80, true),
    venue: text(r.venue, "Venue", 80),
    city: text(r.city, "City", 60),
    state: text(r.state, "State", 30),
    schedule: text(r.schedule, "Day and time", 60),
    startsOn,
    weeks: int(r.weeks, "Weeks", LEAGUE_LIMITS.weeks),
    courts: int(r.courts, "Courts", LEAGUE_LIMITS.courts),
    roundsPerNight: int(r.roundsPerNight, "Rounds per night", LEAGUE_LIMITS.roundsPerNight),
    gamesTo: int(r.gamesTo, "Games to", LEAGUE_LIMITS.gamesTo),
    maxPlayers: int(r.maxPlayers, "Player limit", LEAGUE_LIMITS.maxPlayers),
  };
}

export function createLeague(db: DB, user: PublicUser, raw: unknown, now = Date.now()): { id: string } {
  const clubSlug = raw && typeof raw === "object" ? (raw as { club?: unknown }).club : undefined;
  const clubId = clubSlug ? clubForNewTournament(db, user.id, clubSlug) : null;
  const sr = siteRoleOf(db, user.id);
  if (!clubId && sr !== "owner" && sr !== "director")
    throw new HttpError(403, canCreateInSomeClub(db, user.id) ? "Pick which of your clubs runs this league." : "Start a club first; its leagues are run by the club's admins and directors.");
  const input = checkLeagueInput(raw);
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
      `INSERT INTO leagues (id, name, venue, city, state, schedule, starts_on, weeks, courts, rounds_per_night, games_to, max_players, status, club_id, created_by, created_at, invite_code)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
    ).run(
      id,
      input.name,
      input.venue,
      input.city,
      input.state,
      input.schedule,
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
    );
    nightDates(input.startsOn, input.weeks).forEach((date, i) => db.prepare("INSERT INTO league_nights (league_id, week, date) VALUES (?, ?, ?)").run(id, i + 1, date));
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
  if (has("schedule")) next.schedule = text(r.schedule, "Day and time", 60);
  if (has("status")) {
    if (r.status !== "open" && r.status !== "closed") throw new HttpError(400, "Status must be open or closed.");
    next.status = r.status;
  }
  if (has("startsOn")) {
    next.starts_on = text(r.startsOn, "First night", 10, true);
    if (!dateOk(next.starts_on)) throw new HttpError(400, "Pick the date of the first night.");
  }
  if (has("weeks")) next.weeks = int(r.weeks, "Weeks", LEAGUE_LIMITS.weeks);
  if (has("courts")) next.courts = int(r.courts, "Courts", LEAGUE_LIMITS.courts);
  if (has("roundsPerNight")) next.rounds_per_night = int(r.roundsPerNight, "Rounds per night", LEAGUE_LIMITS.roundsPerNight);
  if (has("maxPlayers")) {
    next.max_players = int(r.maxPlayers, "Player limit", LEAGUE_LIMITS.maxPlayers);
    const n = (db.prepare("SELECT COUNT(*) AS n FROM league_players WHERE league_id = ?").get(id) as { n: number }).n;
    if (next.max_players < n) throw new HttpError(400, `${n} players have already joined, so the limit can't be lower than ${n}.`);
  }
  const nights = nightsOf(db, id);
  if (has("gamesTo")) {
    next.games_to = int(r.gamesTo, "Games to", LEAGUE_LIMITS.gamesTo);
    if (next.games_to !== l.games_to && nights.some((n) => hasScores(n.rounds))) throw new HttpError(400, "Scores are already in, so the game length can't change this season.");
  }
  const lastStarted = Math.max(0, ...nights.filter((n) => n.status !== "planned").map((n) => n.week));
  if (next.weeks < lastStarted) throw new HttpError(400, `Week ${lastStarted} has already been played, so the season can't be shorter than ${lastStarted} weeks.`);
  const reschedule = next.starts_on !== l.starts_on || next.weeks !== l.weeks;
  tx(db, () => {
    db.prepare(
      "UPDATE leagues SET name = ?, venue = ?, city = ?, state = ?, schedule = ?, status = ?, starts_on = ?, weeks = ?, courts = ?, rounds_per_night = ?, games_to = ?, max_players = ? WHERE id = ?",
    ).run(next.name, next.venue, next.city, next.state, next.schedule, next.status, next.starts_on, next.weeks, next.courts, next.rounds_per_night, next.games_to, next.max_players, id);
    if (!reschedule) return;
    const dates = nightDates(next.starts_on, next.weeks);
    const byWeek = new Map(nights.map((n) => [n.week, n]));
    dates.forEach((date, i) => {
      const n = byWeek.get(i + 1);
      if (!n) db.prepare("INSERT INTO league_nights (league_id, week, date) VALUES (?, ?, ?)").run(id, i + 1, date);
      else if (n.status === "planned") db.prepare("UPDATE league_nights SET date = ? WHERE league_id = ? AND week = ?").run(date, id, i + 1);
    });
    db.prepare("DELETE FROM league_nights WHERE league_id = ? AND week > ? AND status = 'planned'").run(id, next.weeks);
  });
}

/** Moves one night that hasn't started (a rainout, a holiday). */
export function moveNight(db: DB, id: string, week: number, user: PublicUser, date: unknown) {
  const l = league(db, id);
  mustManage(db, l, user);
  const n = night(db, id, week);
  if (n.status !== "planned") throw new HttpError(400, "This night has already started, so its date can't change.");
  const d = typeof date === "string" ? date.trim() : "";
  if (!dateOk(d)) throw new HttpError(400, "Pick a date for this night.");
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
    url,
  });
}

/** Leaving keeps your past games (and standings); you just won't be checked in again. */
export function leaveLeague(db: DB, id: string, user: PublicUser) {
  league(db, id);
  db.prepare("DELETE FROM league_players WHERE league_id = ? AND user_id = ?").run(id, user.id);
}

export function addPlayer(db: DB, id: string, user: PublicUser, email: unknown, now = Date.now()) {
  const l = league(db, id);
  mustManage(db, l, user);
  const e = typeof email === "string" ? email.trim().toLowerCase() : "";
  const u = db.prepare("SELECT id FROM users WHERE lower(email) = ?").get(e) as { id: string } | undefined;
  if (!u) throw new HttpError(404, "No Ordinal account uses that email. Ask them to sign up, then add them.");
  addToRoster(db, l, u.id, now);
  return { name: userName(db, u.id), userId: u.id, league: l };
}

export function removePlayer(db: DB, id: string, user: PublicUser, userId: string) {
  const l = league(db, id);
  mustManage(db, l, user);
  db.prepare("DELETE FROM league_players WHERE league_id = ? AND user_id = ?").run(id, userId);
}

function night(db: DB, id: string, week: number): LeagueNight {
  const n = nightsOf(db, id).find((x) => x.week === week);
  if (!n) throw new HttpError(404, "That night isn't on the schedule.");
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

const hasScores = (rounds: LeagueRound[]) => rounds.some((r) => r.games.some((g) => g.score));

/** Checks in who's here and builds the night's rounds. Can be redone until a score is entered. */
export function startNight(db: DB, id: string, week: number, user: PublicUser, present: unknown, rand: () => number = Math.random) {
  const l = league(db, id);
  mustManage(db, l, user);
  const n = night(db, id, week);
  if (hasScores(n.rounds)) throw new HttpError(400, "Scores are in for this night, so its rounds can't be changed.");
  const roster = new Set((db.prepare("SELECT user_id FROM league_players WHERE league_id = ?").all(id) as { user_id: string }[]).map((r) => r.user_id));
  if (!Array.isArray(present) || !present.every((p) => typeof p === "string" && roster.has(p))) throw new HttpError(400, "Check in players from the league's roster.");
  const here = [...new Set(present as string[])];
  let rounds: LeagueRound[];
  try {
    rounds = scheduleNight(here, l.courts, l.rounds_per_night, rand);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "Couldn't build the rounds.");
  }
  saveNight(db, id, { ...n, status: "live", present: here, rounds });
}

/** Organizers, or anyone playing in the game, can enter or clear its score. */
export function setScore(db: DB, id: string, week: number, round: number, game: number, user: PublicUser, score: unknown) {
  const l = league(db, id);
  const n = night(db, id, week);
  const g = n.rounds[round]?.games[game];
  if (!g) throw new HttpError(404, "That game isn't on the schedule.");
  if (!canManage(db, l, user.id) && ![...g.a, ...g.b].includes(user.id)) throw new HttpError(403, "Only the players in this game or the organizers can enter its score.");
  if (n.status === "done" && !canManage(db, l, user.id)) throw new HttpError(400, "This night is finished. Ask an organizer to fix a score.");
  try {
    g.score = checkScore(score, l.games_to);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "Invalid score.");
  }
  saveNight(db, id, n);
}

export function setNightStatus(db: DB, id: string, week: number, user: PublicUser, status: unknown) {
  const l = league(db, id);
  mustManage(db, l, user);
  const n = night(db, id, week);
  if (status === "done") {
    if (!n.rounds.length) throw new HttpError(400, "Start the night before finishing it.");
  } else if (status === "planned") {
    if (hasScores(n.rounds)) throw new HttpError(400, "Scores are in for this night. Clear them first.");
    n.rounds = [];
    n.present = [];
  } else if (status !== "live") throw new HttpError(400, "Unknown night status.");
  saveNight(db, id, { ...n, status: status as NightStatus });
}

// ---- Routes --------------------------------------------------------------------

type Req = Request & { user?: PublicUser | null };

export function mountLeagues(app: Express, db: DB, opts: { fail: (res: Response, e: unknown) => void; mail?: Mailer | null; publicUrl?: string }) {
  const site = (req: Req) => opts.publicUrl ?? `${req.protocol}://${req.headers.host}`;
  const leagueUrl = (req: Req, l: LeagueRow) => `${site(req)}/leagues/${encodeURIComponent(l.id)}`;
  migrateLeagues(db);
  const run = (fn: (req: Req) => unknown, needUser = true) => (req: Req, res: Response) => {
    if (needUser && !req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    try {
      res.json({ ok: true, ...((fn(req) as object) ?? {}) });
    } catch (e) {
      opts.fail(res, e);
    }
  };
  const id = (req: Req) => String(req.params.id);
  const week = (req: Req) => Number(req.params.week);

  app.get("/api/leagues", run((req) => listLeagues(db, req.user), false));
  app.post("/api/leagues", run((req) => createLeague(db, req.user!, req.body)));
  // Invite links: before /:id so "invite" isn't read as a league id.
  app.get("/api/leagues/invite/:code", run((req) => ({ invite: invitePreview(db, String(req.params.code), req.user) }), false));
  app.post(
    "/api/leagues/invite/:code/join",
    run((req) => {
      const l = joinByCode(db, String(req.params.code), req.user!);
      sendQuietly(opts.mail ?? null, welcomeEmail(db, l, req.user!.id, leagueUrl(req, l), null));
      return { id: l.id };
    }),
  );
  app.get("/api/leagues/:id", run((req) => ({ league: leagueDetail(db, id(req), req.user) }), false));
  app.patch("/api/leagues/:id", run((req) => updateLeague(db, id(req), req.user!, req.body)));
  app.delete("/api/leagues/:id", run((req) => deleteLeague(db, id(req), req.user!)));
  app.post("/api/leagues/:id/invite/reset", run((req) => resetInvite(db, id(req), req.user!)));
  app.put("/api/leagues/:id/nights/:week/date", run((req) => moveNight(db, id(req), week(req), req.user!, req.body?.date)));
  app.post("/api/leagues/:id/leave", run((req) => leaveLeague(db, id(req), req.user!)));
  app.post(
    "/api/leagues/:id/players",
    run((req) => {
      const { name, userId, league: l } = addPlayer(db, id(req), req.user!, req.body?.email);
      sendQuietly(opts.mail ?? null, welcomeEmail(db, l, userId, leagueUrl(req, l), req.user!.name));
      return { name };
    }),
  );
  app.delete("/api/leagues/:id/players/:userId", run((req) => removePlayer(db, id(req), req.user!, String(req.params.userId))));
  app.post("/api/leagues/:id/nights/:week/start", run((req) => startNight(db, id(req), week(req), req.user!, req.body?.present)));
  app.put("/api/leagues/:id/nights/:week/status", run((req) => setNightStatus(db, id(req), week(req), req.user!, req.body?.status)));
  app.put(
    "/api/leagues/:id/nights/:week/rounds/:round/games/:game",
    run((req) => setScore(db, id(req), week(req), Number(req.params.round), Number(req.params.game), req.user!, req.body?.score)),
  );
}
