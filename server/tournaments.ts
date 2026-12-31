import { demoTournaments } from "./testPeople";
import { Resolver } from "../src/engine/resolve";
import { addressProblem, cleanAddress, type Address } from "../src/shared/address";
import { placeOnCourt } from "../src/engine/courts";
import { accountsInTournament, kindForTeamSize, ratingTags } from "./ratings";
import { formatDateRange, isIsoDate, parseDateText } from "../src/shared/dates";
import { isTimeZone, sameClock, timeZoneOf, zoneForAddress } from "../src/shared/timezones";
import { randomBytes } from "node:crypto";
import { buildDemo } from "../src/demo";
import {
  setEventSchedule,
  assignCourt,
  clearResult,
  confirmScore,
  disputeScore,
  setCourtAvailable,
  submitScore,
  unassignCourt,
  type Actor,
} from "../src/engine/actions";
import { dropOldCheckIns, resetCheckIns, setCheckedIn } from "../src/engine/checkin";
import { FORMAT_LABELS, type FormatKind } from "../src/engine/formats";
import { dispatch, startLabel } from "../src/engine/scheduler";
import { finishOnCourt, settle } from "../src/engine/settle";
import { addEvent, addPlayers, emptyTournament, removeEvent } from "../src/engine/tournament";
import type { GameScore, Player, ScoringRules, Settings, TournamentState } from "../src/engine/types";
import { can, runsTheDay, STAFF_ROLES, topRole, type Permission, type SiteRole, type StaffRole, type TournamentRole } from "../src/shared/permissions";
import { DEMO_TOURNAMENT_ID, type AdminUser, type BracketSignup, type ClientAction, type DirectorEntry, type NewEventInput, type PlayerRosterEntry, type PublicUser, type TournamentInput, type TournamentSummary } from "../src/shared/api";
import { stmt, tx, type DB } from "./db";
import { canCreateInSomeClub, clubForNewTournament, clubForTournament, clubsByTournament, clubStaffFor, clubStaffRolesIn, clubStaffRolesOf, parseRoles } from "./clubs";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---- Storage ---------------------------------------------------------------

// Parsed tournaments, kept in memory while they're in use so each request and
// score doesn't re-read and re-parse the whole document. Entries are checked
// against the stored version, so a change made any other way is never missed.
// The engine never edits a state in place (every change returns a new object),
// so sharing one parsed copy between requests is safe.
// Bounded by size as well as count: the server runs in 512 MB, and a parsed
// tournament takes several times its JSON size in memory.
const STATE_CACHE_MAX = 100;
const STATE_CACHE_BYTES = 12_000_000; // of JSON
const stateCaches = new WeakMap<DB, { entries: Map<string, { version: number; state: TournamentState; json: string }>; bytes: number }>();
const stateCache = (db: DB) => {
  let c = stateCaches.get(db);
  if (!c) stateCaches.set(db, (c = { entries: new Map(), bytes: 0 }));
  return c;
};
function forget(db: DB, id: string) {
  const c = stateCache(db);
  const old = c.entries.get(id);
  if (!old) return;
  c.bytes -= old.json.length;
  c.entries.delete(id);
}
function remember(db: DB, id: string, version: number, state: TournamentState, json: string) {
  const c = stateCache(db);
  forget(db, id); // most recently used goes last
  c.entries.set(id, { version, state, json });
  c.bytes += json.length;
  while (c.entries.size > 1 && (c.entries.size > STATE_CACHE_MAX || c.bytes > STATE_CACHE_BYTES)) forget(db, c.entries.keys().next().value!);
}

/**
 * The tournament's current state and version: from memory if it changed
 * recently, otherwise read and parsed. `keep: false` doesn't count the read
 * as a use of the memory copy (for sweeps over every tournament).
 */
export function loadTournament(db: DB, id: string, opts: { keep?: boolean } = {}): { state: TournamentState; version: number } | null {
  const entry = loadEntry(db, id, opts.keep ?? true);
  return entry && { state: entry.state, version: entry.version };
}

/** The stored JSON of the current state too, so a response can send it without serializing again. */
export function loadEntry(db: DB, id: string, keep = true): { state: TournamentState; version: number; json: string } | null {
  const v = stmt(db, "SELECT version FROM tournaments INDEXED BY tournaments_meta WHERE id = ?").get(id) as { version: number } | undefined;
  if (!v) {
    forget(db, id);
    return null;
  }
  const hit = stateCache(db).entries.get(id);
  if (hit && hit.version === v.version) {
    if (keep) remember(db, id, hit.version, hit.state, hit.json);
    return hit;
  }
  const row = stmt(db, "SELECT state_json, version FROM tournaments WHERE id = ?").get(id) as { state_json: string; version: number } | undefined;
  if (!row) return null;
  // Only tournaments being changed (saved) are added; reading one that's
  // finished or quiet doesn't push out the ones being played.
  return { state: JSON.parse(row.state_json) as TournamentState, version: row.version, json: row.state_json };
}

/** Just the stored JSON and version, for sending as-is: from memory if it's there, without parsing it if not. */
export function loadJson(db: DB, id: string): { version: number; json: string } | null {
  const v = stmt(db, "SELECT version FROM tournaments INDEXED BY tournaments_meta WHERE id = ?").get(id) as { version: number } | undefined;
  if (!v) return null;
  const hit = stateCache(db).entries.get(id);
  if (hit && hit.version === v.version) return hit;
  const row = stmt(db, "SELECT state_json, version FROM tournaments WHERE id = ?").get(id) as { state_json: string; version: number } | undefined;
  return row ? { version: row.version, json: row.state_json } : null;
}

export function listTournamentIds(db: DB): string[] {
  return (stmt(db, "SELECT id FROM tournaments INDEXED BY tournaments_meta").all() as { id: string }[]).map((r) => r.id);
}

/** Every tournament's id and version, without reading the documents. */
export function listTournamentVersions(db: DB): { id: string; version: number; createdAt: number }[] {
  return (stmt(db, "SELECT id, version, created_at FROM tournaments INDEXED BY tournaments_meta").all() as { id: string; version: number; created_at: number }[]).map((r) => ({
    id: r.id,
    version: r.version,
    createdAt: r.created_at,
  }));
}

function saveTournament(db: DB, id: string, state: TournamentState, expectedVersion: number): number {
  const next = expectedVersion + 1;
  const json = JSON.stringify(state);
  const res = stmt(db, "UPDATE tournaments SET state_json = ?, version = ?, updated_at = ? WHERE id = ? AND version = ?").run(json, next, Date.now(), id, expectedVersion);
  if (res.changes !== 1) throw new HttpError(409, "The tournament changed while saving. Please try again.");
  remember(db, id, next, state, json);
  return next;
}

/** Load, change and save a tournament outside of a client action (e.g. drawing a bracket from registrations). */
export function mutateTournament(db: DB, id: string, fn: (s: TournamentState) => TournamentState, now = Date.now()): Applied {
  const loaded = loadTournament(db, id);
  if (!loaded) throw new HttpError(404, "Tournament not found.");
  const next = settle(fn(loaded.state), now);
  const version = saveTournament(db, id, next, loaded.version);
  if (next.players !== loaded.state.players) ensureClaimCodes(db, next); // states are never edited in place, so same object = same players
  return { state: next, version, before: loaded.state };
}

export function createTournament(db: DB, state: TournamentState, createdBy: string | null = null, now = Date.now(), clubId: string | null = null) {
  db.prepare("INSERT INTO tournaments (id, state_json, version, updated_at, created_by, created_at, club_id) VALUES (?, ?, 1, ?, ?, ?, ?)").run(
    state.id,
    JSON.stringify(state),
    now,
    createdBy,
    now,
    clubId,
  );
  ensureClaimCodes(db, state);
}

// ---- Many tournaments --------------------------------------------------------

export const MAX_COURTS = 64;
/** Per account, so one person can't fill a shared server. */
export const MAX_TOURNAMENTS_PER_USER = 10;

export function checkTournamentInput(v: unknown, partial: boolean): Partial<TournamentInput> {
  const i = (v ?? {}) as Record<string, unknown>;
  const out: Partial<TournamentInput> = {};
  const text = (key: "name" | "venue" | "dates", max: number, required: boolean) => {
    if (i[key] === undefined && partial) return;
    const val = typeof i[key] === "string" ? (i[key] as string).trim() : "";
    if (required && !val) throw new HttpError(400, "Give the tournament a name.");
    if (val.length > max) throw new HttpError(400, `Keep the ${key} under ${max} characters.`);
    out[key] = val;
  };
  text("name", 80, true);
  text("venue", 80, false);
  text("dates", 40, false);
  // Every tournament needs an address; when editing, one is only checked if it's sent.
  if (i.address !== undefined || !partial) {
    const problem = addressProblem(i.address as Record<string, unknown>);
    if (problem) throw new HttpError(400, problem);
    out.address = cleanAddress(i.address as Record<keyof Address, unknown>);
  }
  if (i.timeZone) {
    if (!isTimeZone(i.timeZone)) throw new HttpError(400, "Choose the time zone.");
    out.timeZone = i.timeZone;
  }
  if (i.startDate !== undefined || i.endDate !== undefined) {
    const start = i.startDate ?? "";
    const end = i.endDate || start;
    if (start === "") {
      if (end) throw new HttpError(400, "Choose a start date.");
      out.startDate = "";
      out.endDate = "";
    } else {
      if (!isIsoDate(start) || !isIsoDate(end)) throw new HttpError(400, "Choose valid dates.");
      if (end < start) throw new HttpError(400, "The last day can't be before the first day.");
      if (daysBetween(start, end) > 60) throw new HttpError(400, "Tournaments can run for up to 60 days.");
      out.startDate = start;
      out.endDate = end;
      out.dates = formatDateRange(start, end);
    }
  }
  if (i.courts !== undefined || !partial) {
    if (!isInt(i.courts, 1, MAX_COURTS)) throw new HttpError(400, `Courts must be a whole number from 1 to ${MAX_COURTS}.`);
    out.courts = i.courts;
  }
  return out;
}

/**
 * The time zone after an edit: the one picked, or a new address's, or as it was.
 * Start times keep their clock time (9:00 stays 9:00), except on tournaments
 * from before zones were saved, whose times were set as exact moments.
 */
function changeZone(s: TournamentState, input: Partial<TournamentInput>): Pick<TournamentState, "timeZone" | "events"> {
  const from = timeZoneOf(s);
  const moved = input.address && zoneForAddress(input.address) !== zoneForAddress(s.address);
  const to = input.timeZone ?? (moved ? zoneForAddress(input.address) : from);
  if (to === from) return { events: s.events, ...(input.timeZone || s.timeZone ? { timeZone: to } : {}) };
  // Brackets already being played keep their time, so changing the zone can't stop them.
  const started = new Set([...Object.keys(s.results), ...Object.keys(s.assignments)].map((id) => s.matches[id]?.eventId));
  const events = s.events.map((e) => {
    if (!e.callFrom) return e;
    const callFrom = s.timeZone && !started.has(e.id) ? sameClock(e.callFrom, from, to) : e.callFrom;
    return { ...e, callFrom, startsAt: startLabel(callFrom, to) };
  });
  return { timeZone: to, events };
}

/** Moves undrawn divisions and the refund deadline along with a change of time zone. */
function moveRegistrationTimes(db: DB, tid: string, before: TournamentState, to: string) {
  const from = timeZoneOf(before);
  if (from === to) return;
  const move = (ms: number) => (before.timeZone ? sameClock(ms, from, to) : ms);
  for (const d of db.prepare("SELECT id, call_from AS at FROM divisions WHERE tournament_id = ? AND status != 'drawn' AND call_from IS NOT NULL").all(tid) as { id: string; at: number }[])
    db.prepare("UPDATE divisions SET call_from = ?, starts_at = ? WHERE id = ?").run(move(d.at), startLabel(move(d.at), to), d.id);
  const r = db.prepare("SELECT refund_until AS at FROM registration_settings WHERE tournament_id = ?").get(tid) as { at: number | null } | undefined;
  if (r?.at) db.prepare("UPDATE registration_settings SET refund_until = ? WHERE tournament_id = ?").run(move(r.at), tid);
}

/** A start time's label ("Sat 9:00 AM"), on the tournament's own clock. */
export const venueLabel = (db: DB, tid: string, ms: number) => startLabel(ms, timeZoneOf(loadTournament(db, tid)?.state ?? {}));

/** Changes a tournament's name, venue, address, dates or number of courts. Courts in use can't be removed. */
export function updateTournamentInfo(s: TournamentState, input: Partial<TournamentInput>): TournamentState {
  let courts = s.courts;
  if (input.courts !== undefined && input.courts !== s.courts.length) {
    if (input.courts > s.courts.length) {
      const used = new Set(s.courts.map((c) => c.id));
      courts = [...s.courts];
      for (let n = 1; courts.length < input.courts; n++) {
        if (used.has(`c${n}`)) continue;
        courts.push({ id: `c${n}`, name: `Court ${courts.length + 1}`, available: true });
        used.add(`c${n}`);
      }
    } else {
      const removed = s.courts.slice(input.courts);
      const busy = removed.filter((c) => Object.values(s.assignments).some((a) => a.courtId === c.id));
      if (busy.length) throw new HttpError(409, `${busy.map((c) => c.name).join(", ")} ${busy.length > 1 ? "have" : "has"} a match on it. Finish or move it first.`);
      courts = s.courts.slice(0, input.courts);
    }
  }
  return {
    ...s,
    name: input.name ?? s.name,
    venue: input.venue ?? s.venue,
    ...(input.address ? { address: input.address } : {}),
    ...changeZone(s, input),
    dates: input.dates ?? s.dates,
    ...(input.startDate !== undefined ? { startDate: input.startDate || undefined, endDate: input.endDate || undefined } : {}),
    courts,
  };
}

function tournamentSlug(name: string) {
  return `${slug(name).slice(0, 30)}-${randomBytes(3).toString("hex")}`;
}

/** Creates an empty tournament; the creator becomes its director. */
export function createNewTournament(db: DB, user: PublicUser, raw: unknown, now = Date.now(), allow: () => boolean = () => true): TournamentSummary {
  const clubSlug = raw && typeof raw === "object" ? (raw as { club?: unknown }).club : undefined;
  // In a club: its Tournament Directors. Without one: the site owner, and accounts still holding the old site-wide director role.
  const clubId = clubSlug ? clubForNewTournament(db, user.id, clubSlug) : null;
  const sr = siteRoleOf(db, user.id);
  if (!clubId && sr !== "owner" && sr !== "director")
    throw new HttpError(
      403,
      canCreateInSomeClub(db, user.id) ? "Pick which of your clubs hosts this tournament." : "Apply to be a Tournament Director first. Once you're approved, you can create tournaments for your club.",
    );
  const input = checkTournamentInput(raw, false) as TournamentInput;
  // New tournaments need every detail; ones from before this can still be edited with gaps.
  if (!input.venue) throw new HttpError(400, "Add the venue name.");
  if (!input.startDate) throw new HttpError(400, "Choose the first and last day.");
  if (!allow()) throw new HttpError(429, "Too many new tournaments. Try again later.");
  const mine = (db.prepare("SELECT COUNT(*) AS n FROM tournaments WHERE created_by = ?").get(user.id) as { n: number }).n;
  if (mine >= MAX_TOURNAMENTS_PER_USER) throw new HttpError(429, `You can create up to ${MAX_TOURNAMENTS_PER_USER} tournaments. Delete an old one first.`);
  let id = tournamentSlug(input.name);
  while (loadTournament(db, id)) id = tournamentSlug(input.name);
  const state = emptyTournament({ id, ...input, timeZone: input.timeZone ?? zoneForAddress(input.address) });
  createTournament(db, state, user.id, now, clubId);
  if (!clubId) addDirector(db, id, user.id); // in a club, the club role already makes them Tournament Director
  return summarize(db, listContext(db, user.id), id, coreOf(state, now), now);
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Real dates if set; otherwise a guess from the old free-text dates, in the year the tournament was created. */
export function tournamentDates(state: TournamentState, createdAt: number): { startDate: string | null; endDate: string | null } {
  if (state.startDate) return { startDate: state.startDate, endDate: state.endDate ?? state.startDate };
  const guess = state.dates ? parseDateText(state.dates, new Date(createdAt || Date.now()).getFullYear()) : null;
  return { startDate: guess?.start ?? null, endDate: guess?.end ?? null };
}

/** What a tournament's card needs from its document; worked out once per version. */
interface Core {
  name: string;
  venue: string;
  address: NonNullable<TournamentState["address"]> | null;
  timeZone: string;
  flyer: NonNullable<TournamentState["flyer"]> | null;
  dates: string;
  startDate: string | null;
  endDate: string | null;
  courts: number;
  brackets: number;
  /** Everyone on the draw, as `p:<playerId>`. */
  players: string[];
  /** Drawn brackets, without their teams. */
  drawn: BracketSignup[];
  /** Each bracket's id, name and team size (for Find events). */
  events: { id: string; name: string; teamSize: number }[];
}
const coreCaches = new WeakMap<DB, Map<string, { version: number; core: Core }>>();

function coreOf(state: TournamentState, createdAt: number): Core {
  const drawn: BracketSignup[] = state.events.map((ev) => {
    const teams = Object.values(state.teams).filter((t) => t.eventId === ev.id);
    return {
      id: ev.id,
      name: ev.name,
      status: "drawn",
      teamSize: Math.max(1, ...teams.map((t) => t.playerIds.length)),
      players: new Set(teams.flatMap((t) => t.playerIds)).size,
      teamCount: teams.length,
    };
  });
  return {
    name: state.name,
    venue: state.venue,
    address: state.address ?? null,
    timeZone: timeZoneOf(state),
    flyer: state.flyer ?? null,
    dates: state.dates,
    ...tournamentDates(state, createdAt),
    courts: state.courts.length,
    brackets: state.events.length,
    players: Object.keys(state.players).map((p) => `p:${p}`),
    drawn,
    events: drawn.map((d) => ({ id: d.id, name: d.name, teamSize: d.teamSize })),
  };
}

/**
 * The card details of a tournament, from memory when its version hasn't
 * changed, so listing every tournament doesn't re-read every document.
 */
export function tournamentCore(db: DB, id: string, version: number, createdAt: number): Core | null {
  let cache = coreCaches.get(db);
  if (!cache) coreCaches.set(db, (cache = new Map()));
  const hit = cache.get(id);
  if (hit && hit.version === version) return hit.core;
  const entry = loadEntry(db, id, false);
  if (!entry) return null;
  const core = coreOf(entry.state, createdAt);
  cache.set(id, { version: entry.version, core });
  return core;
}

type DivisionRow = { id: string; name: string; status: "open" | "closed"; team_size: number };

/**
 * Everything a tournament card needs from the other tables, for every
 * tournament at once: a handful of queries per list instead of several per
 * tournament.
 */
function listContext(db: DB, userId: string | undefined) {
  const regOpen = new Set((stmt(db, "SELECT tournament_id FROM registration_settings WHERE open = 1").all() as { tournament_id: string }[]).map((r) => r.tournament_id));
  const clubs = clubsByTournament(db);
  const divisions = new Map<string, DivisionRow[]>();
  for (const d of stmt(db, "SELECT tournament_id, id, name, status, team_size FROM divisions WHERE status != 'drawn' ORDER BY created_at").all() as (DivisionRow & {
    tournament_id: string;
  })[]) {
    const list = divisions.get(d.tournament_id) ?? [];
    list.push(d);
    divisions.set(d.tournament_id, list);
  }
  const byUser = <T,>(sql: string, map: (r: Record<string, unknown>) => [string, T]) =>
    new Map(userId ? (stmt(db, sql).all(userId) as Record<string, unknown>[]).map(map) : []);
  const links = byUser("SELECT tournament_id, player_id FROM player_links WHERE user_id = ?", (r) => [r.tournament_id as string, r.player_id as string]);
  const staff = byUser("SELECT tournament_id, role FROM tournament_directors WHERE user_id = ?", (r) => [
    r.tournament_id as string,
    (r.role === "co_director" ? "co_director" : "director") as StaffRole,
  ]);
  const clubRoles = userId ? clubStaffRolesOf(db, userId) : new Map<string, StaffRole>();
  const entered = byUser(
    `SELECT DISTINCT d.tournament_id FROM entry_members m JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
     WHERE m.user_id = ? AND m.status = 'accepted' AND e.state != 'withdrawn'`,
    (r) => [r.tournament_id as string, true],
  );
  return {
    userId,
    regOpen,
    demo: demoTournaments(db),
    divisions: (tid: string) => divisions.get(tid) ?? [],
    club: (tid: string) => clubs.get(tid)?.brand ?? null,
    linked: (tid: string) => links.get(tid) ?? null,
    entered: (tid: string) => entered.has(tid),
    /** Same as staffRoleOf: given here or through the hosting club, whichever is higher. */
    staffRole: (tid: string): StaffRole | null => {
      const own = staff.get(tid) ?? null;
      const clubId = clubs.get(tid)?.clubId;
      const viaClub = clubId ? (clubRoles.get(clubId) ?? null) : null;
      return topRole([own, viaClub]) as StaffRole | null;
    },
  };
}
type ListContext = ReturnType<typeof listContext>;

function summarize(db: DB, ctx: ListContext, id: string, core: Core, createdAt: number): TournamentSummary {
  const linked = ctx.linked(id);
  const { players, bracketSignups } = divisionSignups(db, id, new Set(core.players), false, ctx.divisions(id));
  return {
    id,
    name: core.name,
    venue: core.venue,
    address: core.address,
    timeZone: core.timeZone,
    flyer: core.flyer,
    dates: core.dates,
    startDate: core.startDate,
    endDate: core.endDate,
    entered: !!ctx.userId && (!!linked || ctx.entered(id)),
    courts: core.courts,
    brackets: core.brackets,
    players,
    bracketSignups: [...core.drawn, ...bracketSignups],
    role: ctx.staffRole(id) ?? (linked ? "player" : null),
    club: ctx.club(id),
    registrationOpen: ctx.regOpen.has(id),
    isDemo: ctx.demo.has(id),
    createdAt,
  };
}

/**
 * Divisions still taking (or done taking) registrations: how many players
 * and teams each has, and with `withTeams`, who they are. Adds each person to
 * `everyone`, so the total counts them once across every bracket.
 */
function divisionSignups(
  db: DB,
  id: string,
  everyone: Set<string>,
  withTeams: boolean,
  divisions = stmt(db, "SELECT id, name, status, team_size FROM divisions WHERE tournament_id = ? AND status != 'drawn' ORDER BY created_at").all(id) as DivisionRow[],
): Pick<TournamentSummary, "players" | "bracketSignups"> {
  const bracketSignups: BracketSignup[] = [];
  if (!divisions.length) return { players: everyone.size, bracketSignups };
  const tags = withTeams ? ratingTags(db) : null;
  const entries = stmt(db, "SELECT id FROM entries WHERE division_id = ? AND state = 'active' ORDER BY created_at, rowid");
  const members = stmt(
    db,
    `SELECT m.user_id AS userId, m.status, u.name, l.player_id AS playerId FROM entry_members m
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN player_links l ON l.tournament_id = ? AND l.user_id = m.user_id
     WHERE m.entry_id = ? ORDER BY m.role = 'partner', m.rowid`,
  );
  for (const d of divisions) {
    const ids = new Set<string>();
    const teams = (entries.all(d.id) as { id: string }[]).map((e) => {
      const ms = members.all(id, e.id) as { userId: string | null; status: string; name: string | null; playerId: string | null }[];
      const accepted = ms.filter((m) => m.status === "accepted" && m.userId);
      accepted.forEach((m) => ids.add(m.playerId ? `p:${m.playerId}` : `u:${m.userId}`));
      return {
        names: accepted.map((m) => m.name ?? "Player"),
        people: accepted.map((m) => ({ userId: m.userId })),
        ratings: accepted.map((m) => tags?.user(m.userId, kindForTeamSize(d.team_size)) ?? null),
        needsPartner: d.team_size > 1 && accepted.length < d.team_size,
      };
    });
    ids.forEach((k) => everyone.add(k));
    // Empty divisions (most of the standard set, early on) would only pad the list.
    if (teams.length === 0) continue;
    const row: BracketSignup = { id: d.id, name: d.name, status: d.status, teamSize: d.team_size, players: ids.size, teamCount: teams.length };
    if (withTeams) row.teams = teams;
    bracketSignups.push(row);
  }
  return { players: everyone.size, bracketSignups };
}

/**
 * Who's signed up to each bracket, by name with ratings: drawn brackets use
 * the teams on the draw (in seed order), divisions use their active entries.
 * Loaded when someone opens a tournament card's bracket list, not with the
 * list itself (with many tournaments that would be megabytes).
 */
export function tournamentSignups(db: DB, id: string): BracketSignup[] {
  const loaded = loadTournament(db, id, { keep: false });
  if (!loaded) throw new HttpError(404, "Tournament not found.");
  const state = loaded.state;
  const tags = ratingTags(db);
  const accounts = accountsInTournament(db, id);
  const drawn: BracketSignup[] = state.events.map((ev) => {
    const teams = Object.values(state.teams)
      .filter((t) => t.eventId === ev.id)
      .sort((x, y) => x.seed - y.seed);
    return {
      id: ev.id,
      name: ev.name,
      status: "drawn",
      teamSize: Math.max(1, ...teams.map((t) => t.playerIds.length)),
      players: new Set(teams.flatMap((t) => t.playerIds)).size,
      teamCount: teams.length,
      teams: teams.map((t) => ({
        names: t.playerIds.map((p) => state.players[p]?.name ?? "Player"),
        people: t.playerIds.map((p) => (accounts[p] ? { userId: accounts[p].userId } : { userId: null, playerId: p, tournamentId: id })),
        ratings: t.playerIds.map((p) => tags.player(id, p, kindForTeamSize(t.playerIds.length))),
        needsPartner: false,
      })),
    };
  });
  return [...drawn, ...divisionSignups(db, id, new Set(), true).bracketSignups];
}

/** Every tournament on this server, the user's own first, then newest first. */
export function listTournaments(db: DB, userId: string | undefined): TournamentSummary[] {
  const rank = (t: TournamentSummary) => (!t.role ? 9 : t.role === "player" ? 5 : STAFF_ROLES.indexOf(t.role));
  const out: TournamentSummary[] = [];
  const ctx = listContext(db, userId);
  for (const r of listTournamentVersions(db)) {
    const core = tournamentCore(db, r.id, r.version, r.createdAt);
    if (core) out.push(summarize(db, ctx, r.id, core, r.createdAt));
  }
  return out.sort((a, b) => rank(a) - rank(b) || b.createdAt - a.createdAt || a.name.localeCompare(b.name));
}

export function listDirectors(db: DB, tournamentId: string): DirectorEntry[] {
  const own = db
    .prepare("SELECT u.id AS userId, u.name, u.email, d.role FROM tournament_directors d JOIN users u ON u.id = d.user_id WHERE d.tournament_id = ? ORDER BY u.name")
    .all(tournamentId) as { userId: string; name: string; email: string; role: StaffRole }[];
  return own
    .map((d): DirectorEntry => ({ ...d, roles: [d.role] }))
    .concat(
      clubStaffFor(db, tournamentId)
        .filter((c) => !assignedStaffRole(db, tournamentId, c.userId))
        .map((c) => ({ ...c, role: c.roles[0], viaClub: true })),
    )
    .sort((a, b) => STAFF_ROLES.indexOf(a.role) - STAFF_ROLES.indexOf(b.role) || a.name.localeCompare(b.name));
}

/** What can be given in one tournament: only used where no club hosts it. */
export function checkStaffRole(v: unknown): StaffRole {
  if (v === "director" || v === "co_director") return v;
  throw new HttpError(400, "Choose Tournament Director or Co-Tournament Director.");
}

/** Who may give or take away a staff role: Tournament Directors only by the owner. */
const staffPerm = (role: StaffRole): Permission => (role === "director" ? "staff.directors" : "staff.coDirectors");

const leadCount = (db: DB, tid: string) => listDirectors(db, tid).filter((d) => d.roles.includes("director")).length;

/** Gives the account with this email a staff role here (or changes their role). */
export function addDirectorByEmail(db: DB, tournamentId: string, actorId: string, emailRaw: unknown, roleRaw: unknown = "co_director"): DirectorEntry {
  const role = checkStaffRole(roleRaw);
  requirePerm(db, tournamentId, actorId, staffPerm(role), role === "director" ? "add Tournament Directors (only the site owner can)" : "add co-directors");
  // A club's events are staffed by its own members, with the roles they hold in the club.
  const club = clubForTournament(db, tournamentId);
  if (club) throw new HttpError(400, `${club.name} runs this tournament, so give people their roles on the club's page.`);
  const email = typeof emailRaw === "string" ? emailRaw.trim().toLowerCase() : "";
  if (!email || email.length > 200) throw new HttpError(400, "Enter their email address.");
  const u = db.prepare("SELECT id, name, email FROM users WHERE lower(email) = ?").get(email) as { id: string; name: string; email: string } | undefined;
  if (!u) throw new HttpError(404, "No account uses that email. Ask them to sign up first, then add them.");
  const current = assignedStaffRole(db, tournamentId, u.id);
  if (current === "director" && role !== "director") {
    requirePerm(db, tournamentId, actorId, "staff.directors", "change a Tournament Director's role");
    if (leadCount(db, tournamentId) <= 1) throw new HttpError(400, "A tournament needs at least one Tournament Director.");
  }
  addDirector(db, tournamentId, u.id, role);
  return { userId: u.id, name: u.name, email: u.email, role, roles: [role] };
}

export function removeDirector(db: DB, tournamentId: string, actorId: string, userId: unknown) {
  if (typeof userId !== "string") throw new HttpError(400, "Invalid request.");
  const role = assignedStaffRole(db, tournamentId, userId);
  if (!role) {
    if (clubStaffRolesIn(db, tournamentId, userId).length) throw new HttpError(400, "Their role comes from the club. Change it on the club's page.");
    throw new HttpError(404, "That person isn't on this tournament's staff.");
  }
  requirePerm(db, tournamentId, actorId, staffPerm(role), role === "director" ? "remove Tournament Directors (only the site owner can)" : "remove co-directors");
  if (role === "director" && leadCount(db, tournamentId) <= 1) throw new HttpError(400, "A tournament needs at least one Tournament Director.");
  db.prepare("DELETE FROM tournament_directors WHERE tournament_id = ? AND user_id = ?").run(tournamentId, userId);
}

// ---- Site owner: users and site roles ---------------------------------------------

export function listUsers(db: DB, query: unknown): AdminUser[] {
  const q = typeof query === "string" ? query.trim().toLowerCase().slice(0, 100) : "";
  const users = db
    .prepare(
      `SELECT id, name, email, site_role, created_at FROM users
       WHERE deleted_at IS NULL AND (? = '' OR lower(name) LIKE '%' || ? || '%' OR lower(email) LIKE '%' || ? || '%')
       ORDER BY (site_role = 'owner') DESC, (site_role = 'director') DESC, name LIMIT 200`,
    )
    .all(q, q, q) as { id: string; name: string; email: string; site_role: string | null; created_at: number }[];
  const names = new Map((db.prepare("SELECT id, state_json FROM tournaments").all() as { id: string; state_json: string }[]).map((t) => [t.id, JSON.parse(t.state_json).name as string]));
  const staff = db.prepare("SELECT tournament_id, role FROM tournament_directors WHERE user_id = ?");
  const plays = db.prepare("SELECT tournament_id FROM player_links WHERE user_id = ?");
  const clubs = db.prepare("SELECT c.slug, c.name, m.roles FROM club_members m JOIN clubs c ON c.id = m.club_id WHERE m.user_id = ? ORDER BY c.name");
  return users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    siteRole: u.site_role === "owner" || u.site_role === "director" ? u.site_role : null,
    createdAt: u.created_at,
    clubs: (clubs.all(u.id) as { slug: string; name: string; roles: string }[]).map((c) => ({ slug: c.slug, name: c.name, roles: parseRoles(c.roles) })),
    tournaments: [
      ...(staff.all(u.id) as { tournament_id: string; role: string }[]).map((r) => ({
        id: r.tournament_id,
        name: names.get(r.tournament_id) ?? r.tournament_id,
        role: (r.role === "co_director" ? "co_director" : "director") as StaffRole,
      })),
      ...(plays.all(u.id) as { tournament_id: string }[]).map((r) => ({ id: r.tournament_id, name: names.get(r.tournament_id) ?? r.tournament_id, role: "player" as const })),
    ],
  }));
}

export function setSiteRole(db: DB, actorId: string, userId: unknown, roleRaw: unknown) {
  if (siteRoleOf(db, actorId) !== "owner") throw new HttpError(403, "Only the site owner can change roles.");
  if (typeof userId !== "string" || !db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId)) throw new HttpError(404, "User not found.");
  const role: SiteRole = roleRaw === "owner" || roleRaw === "director" ? roleRaw : roleRaw === null || roleRaw === "none" ? null : (() => {
    throw new HttpError(400, "Unknown role.");
  })();
  // Tournament Directors belong to a club now: they apply, and the owner approves them into it.
  if (role === "director" && siteRoleOf(db, userId) !== "director") throw new HttpError(400, "Make someone a Tournament Director by approving their application, or on their club's page.");
  if (siteRoleOf(db, userId) === "owner" && role !== "owner") {
    const owners = (db.prepare("SELECT COUNT(*) AS n FROM users WHERE site_role = 'owner'").get() as { n: number }).n;
    if (owners <= 1) throw new HttpError(400, "The site needs at least one owner. Make someone else owner first.");
  }
  db.prepare("UPDATE users SET site_role = ? WHERE id = ?").run(role, userId);
}

/** Makes the accounts with these emails site owners (from the OWNER_EMAILS setting). */
/**
 * Makes the accounts with these emails site owners, but only once the address is
 * confirmed: otherwise whoever signs up first with an owner's email would get the
 * keys to the whole site.
 */
export function applyOwnerEmails(db: DB, emails: string[]) {
  for (const e of emails)
    db.prepare("UPDATE users SET site_role = 'owner' WHERE lower(email) = ? AND email_verified_at IS NOT NULL").run(e.trim().toLowerCase());
}

/** Deletes a tournament and everything in it. Refused once money has changed hands, and for the demo. */
export function deleteTournament(db: DB, tournamentId: string) {
  if (tournamentId === DEMO_TOURNAMENT_ID) throw new HttpError(400, "The demo tournament can't be deleted. Use Reset demo instead.");
  const paid = db.prepare("SELECT 1 FROM orders WHERE tournament_id = ? AND status = 'paid' LIMIT 1").get(tournamentId);
  if (paid) throw new HttpError(409, "Players have paid entry fees here, so it can't be deleted. Close registration instead.");
  tx(db, () => {
    db.prepare("DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE tournament_id = ?)").run(tournamentId);
    db.prepare("DELETE FROM orders WHERE tournament_id = ?").run(tournamentId);
    db.prepare("DELETE FROM push_subscriptions WHERE tournament_id = ?").run(tournamentId);
    db.prepare("DELETE FROM tournaments WHERE id = ?").run(tournamentId); // cascades to directors, links, registration
  });
}

/**
 * Removes a tournament and every row about it in any table, with none of
 * deleteTournament's guards: for clearing sample data off a server, never for real events.
 */
export function purgeTournament(db: DB, tournamentId: string) {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'tournaments'").all() as { name: string }[])
    .map((t) => t.name)
    .filter((name) => (db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]).some((c) => c.name === "tournament_id"));
  tx(db, () => {
    db.prepare("DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE tournament_id = ?)").run(tournamentId);
    // Entries hang off divisions, not the tournament directly.
    db.prepare("DELETE FROM entries WHERE division_id IN (SELECT id FROM divisions WHERE tournament_id = ?)").run(tournamentId);
    for (const name of tables) db.prepare(`DELETE FROM "${name}" WHERE tournament_id = ?`).run(tournamentId);
    db.prepare("DELETE FROM tournaments WHERE id = ?").run(tournamentId);
  });
}

/** Every player gets a claim code the director can hand out. */
export function ensureClaimCodes(db: DB, state: TournamentState) {
  const existing = new Set(
    (db.prepare("SELECT player_id FROM player_links WHERE tournament_id = ?").all(state.id) as { player_id: string }[]).map((r) => r.player_id),
  );
  const insert = db.prepare("INSERT INTO player_links (tournament_id, player_id, claim_code) VALUES (?, ?, ?)");
  for (const p of Object.keys(state.players)) {
    if (existing.has(p)) continue;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        insert.run(state.id, p, newClaimCode());
        break;
      } catch {
        /* code collision: retry */
      }
    }
  }
}

function newClaimCode(): string {
  // 8 chars from an unambiguous alphabet, e.g. "K7QM-3XPD"
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(8);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

// ---- Roles -----------------------------------------------------------------

/** Signed in and helps run events somewhere: site owner or Tournament Director, any club role but Player, or staff of any tournament. */
export function runsEvents(db: DB, userId: string | undefined): boolean {
  if (!userId) return false;
  const role = siteRoleOf(db, userId);
  if (role === "owner" || role === "director") return true;
  return !!db
    .prepare("SELECT 1 FROM club_members WHERE user_id = ? AND roles <> 'player' UNION ALL SELECT 1 FROM tournament_directors WHERE user_id = ? LIMIT 1")
    .get(userId, userId);
}

export function siteRoleOf(db: DB, userId: string | undefined): SiteRole {
  if (!userId) return null;
  const row = db.prepare("SELECT site_role FROM users WHERE id = ?").get(userId) as { site_role: string | null } | undefined;
  return row?.site_role === "owner" || row?.site_role === "director" ? row.site_role : null;
}

/** The staff role a user was given in this tournament only (not through its club). */
function assignedStaffRole(db: DB, tournamentId: string, userId: string): StaffRole | null {
  const row = stmt(db, "SELECT role FROM tournament_directors WHERE tournament_id = ? AND user_id = ?").get(tournamentId, userId) as
    | { role: string }
    | undefined;
  return row ? (row.role === "co_director" ? "co_director" : "director") : null;
}

/**
 * Every role a user holds in a tournament: given here, through the club hosting
 * it, and as a player. What they can do is all of these added together.
 */
export function rolesIn(db: DB, tournamentId: string, userId: string | undefined): Exclude<TournamentRole, null>[] {
  if (!userId) return [];
  if (siteRoleOf(db, userId) === "owner") return ["owner"];
  const own = assignedStaffRole(db, tournamentId, userId);
  const viaClub = clubStaffRolesIn(db, tournamentId, userId);
  return [...STAFF_ROLES.filter((r) => r === own || viaClub.includes(r)), ...(linkedPlayerId(db, tournamentId, userId) ? (["player"] as const) : [])];
}

/** The strongest of them: site owner, then staff, then player. */
export const roleIn = (db: DB, tournamentId: string, userId: string | undefined): TournamentRole => topRole(rolesIn(db, tournamentId, userId));

/** Throws 401/403 unless the user has this permission in the tournament. */
export function requirePerm(db: DB, tournamentId: string, userId: string | undefined, perm: Permission, what = "do that") {
  if (!userId) throw new HttpError(401, "Sign in first.");
  if (!can(rolesIn(db, tournamentId, userId), perm)) throw new HttpError(403, `Your role in this tournament can't ${what}.`);
}

/** Owner, director or co-director: the people who run the whole day. */
export function isDirector(db: DB, tournamentId: string, userId: string | undefined): boolean {
  return runsTheDay(rolesIn(db, tournamentId, userId));
}

export function linkedPlayerId(db: DB, tournamentId: string, userId: string | undefined): string | null {
  if (!userId) return null;
  const row = stmt(db, "SELECT player_id FROM player_links WHERE tournament_id = ? AND user_id = ?").get(tournamentId, userId) as
    | { player_id: string }
    | undefined;
  return row?.player_id ?? null;
}

export function addDirector(db: DB, tournamentId: string, userId: string, role: StaffRole = "director") {
  db.prepare(
    "INSERT INTO tournament_directors (tournament_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (tournament_id, user_id) DO UPDATE SET role = excluded.role",
  ).run(tournamentId, userId, role);
}

export function linkPlayer(db: DB, tournamentId: string, playerId: string, userId: string) {
  db.prepare("UPDATE player_links SET user_id = ? WHERE tournament_id = ? AND player_id = ?").run(userId, tournamentId, playerId);
}

/** Links the user to the player whose claim code matches. Returns the player id. */
export function claimPlayer(db: DB, tournamentId: string, userId: string, code: string): string {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const formatted = `${clean.slice(0, 4)}-${clean.slice(4)}`;
  const row = db.prepare("SELECT player_id, user_id FROM player_links WHERE tournament_id = ? AND claim_code = ?").get(tournamentId, formatted) as
    | { player_id: string; user_id: string | null }
    | undefined;
  if (!row) throw new HttpError(400, "That claim code doesn't match any player in this tournament.");
  if (row.user_id && row.user_id !== userId) throw new HttpError(409, "That player is already linked to another account. Ask the director for help.");
  const current = linkedPlayerId(db, tournamentId, userId);
  if (current && current !== row.player_id) throw new HttpError(409, "Your account is already tied to another player in this tournament.");
  linkPlayer(db, tournamentId, row.player_id, userId);
  return row.player_id;
}

export function roster(db: DB, tournamentId: string): PlayerRosterEntry[] {
  const t = loadTournament(db, tournamentId);
  if (!t) return [];
  const rows = db
    .prepare(
      "SELECT pl.player_id, pl.claim_code, u.name AS claimed_by FROM player_links pl LEFT JOIN users u ON u.id = pl.user_id WHERE pl.tournament_id = ?",
    )
    .all(tournamentId) as { player_id: string; claim_code: string; claimed_by: string | null }[];
  return rows
    .filter((r) => t.state.players[r.player_id])
    .map((r) => ({ playerId: r.player_id, name: t.state.players[r.player_id].name, claimCode: r.claim_code, claimedBy: r.claimed_by }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---- Input validation (everything from the client is untrusted) -----------

const isStr = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** A courts-open time: null/undefined, or a whole-millisecond timestamp. */
export function checkCallFrom(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (!isInt(v, 0, 8.64e15)) throw new HttpError(400, "Invalid start time.");
  return v;
}

function checkGames(v: unknown): GameScore[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > 5) throw new HttpError(400, "Invalid score.");
  return v.map((g) => {
    if (!Array.isArray(g) || g.length !== 2 || !isInt(g[0], 0, 99) || !isInt(g[1], 0, 99)) throw new HttpError(400, "Invalid score.");
    return [g[0], g[1]] as GameScore;
  });
}

function checkRules(v: unknown): ScoringRules {
  const r = v as ScoringRules;
  if (!r || (r.gamesToWin !== 1 && r.gamesToWin !== 2) || !isInt(r.pointsToWin, 5, 31) || !isInt(r.winBy, 1, 2))
    throw new HttpError(400, "Invalid scoring rules.");
  if (r.cap !== undefined && !isInt(r.cap, r.pointsToWin, 40)) throw new HttpError(400, "Invalid score cap.");
  return { gamesToWin: r.gamesToWin, pointsToWin: r.pointsToWin, winBy: r.winBy, ...(r.cap !== undefined ? { cap: r.cap } : {}) };
}

function checkNewEvent(v: unknown): NewEventInput {
  const i = v as NewEventInput;
  if (!i || !isStr(i.name?.trim(), 80)) throw new HttpError(400, "Give the bracket a name (up to 80 characters).");
  if (!(i.format in FORMAT_LABELS)) throw new HttpError(400, "Unknown format.");
  if (!Array.isArray(i.teams) || i.teams.length < 2 || i.teams.length > 128) throw new HttpError(400, "Add between 2 and 128 teams.");
  const teams = i.teams.map((t) => {
    if (!Array.isArray(t) || t.length < 1 || t.length > 2 || !t.every((n) => isStr(typeof n === "string" ? n.trim() : n, 60)))
      throw new HttpError(400, "Each team needs 1 or 2 player names (up to 60 characters each).");
    return t.map((n) => n.trim());
  });
  const pools = i.pools ?? 2;
  const adv = i.advancePerPool ?? 2;
  const usesPools = i.format === "pools_se" || i.format === "pools_de";
  if (usesPools) {
    if (!isInt(pools, 1, 16) || !isInt(adv, 1, 16)) throw new HttpError(400, "Invalid pool settings.");
    if (teams.length < pools * 2) throw new HttpError(400, `${pools} pools need at least ${pools * 2} teams.`);
    if (pools * adv < 2) throw new HttpError(400, "At least 2 teams must advance to the playoff.");
  }
  return {
    name: i.name.trim(),
    startsAt: isStr(i.startsAt, 40) ? i.startsAt : "",
    format: i.format as FormatKind,
    rules: checkRules(i.rules),
    playoffRules: i.playoffRules ? checkRules(i.playoffRules) : undefined,
    pools,
    advancePerPool: adv,
    thirdPlace: !!i.thirdPlace,
    gfReset: !!i.gfReset,
    doubleRoundRobin: !!i.doubleRoundRobin,
    callFrom: checkCallFrom(i.callFrom),
    courtIds: checkCourtIds(i.courtIds) ?? undefined,
    teams,
  };
}

function checkSettings(v: unknown, current: Settings): Settings {
  const s = (v ?? {}) as Partial<Settings>;
  const next = { ...current };
  if (s.autoDispatch !== undefined) next.autoDispatch = !!s.autoDispatch;
  if (s.restMinutes !== undefined) {
    if (!isInt(s.restMinutes, 0, 120)) throw new HttpError(400, "Rest must be 0–120 minutes.");
    next.restMinutes = s.restMinutes;
  }
  if (s.courtsPerBracket !== undefined) {
    if (!isInt(s.courtsPerBracket, 0, MAX_COURTS)) throw new HttpError(400, `Courts per bracket must be 0–${MAX_COURTS}.`);
    next.courtsPerBracket = s.courtsPerBracket;
  }
  if (s.autoConfirmMinutes !== undefined) {
    if (!isInt(s.autoConfirmMinutes, 1, 120)) throw new HttpError(400, "Auto-confirm must be 1–120 minutes.");
    next.autoConfirmMinutes = s.autoConfirmMinutes;
  }
  if (s.requireCheckIn !== undefined) next.requireCheckIn = !!s.requireCheckIn;
  if (s.countsForOrs !== undefined) next.countsForOrs = !!s.countsForOrs;
  if (s.noShowMinutes !== undefined) {
    if (!isInt(s.noShowMinutes, 1, 120)) throw new HttpError(400, "No-show time must be 1–120 minutes.");
    next.noShowMinutes = s.noShowMinutes;
  }
  return next;
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 24) || "event";
}

// ---- Applying actions ------------------------------------------------------

/** Permission each action needs (see src/shared/permissions.ts). */
const ACTION_PERM: Record<ClientAction["type"], Permission> = {
  submitScore: "scores.own",
  confirmScore: "scores.own",
  disputeScore: "scores.own",
  clearResult: "scores.any",
  assignCourt: "courts",
  unassignCourt: "courts",
  placeOnCourt: "courts",
  setCourtAvailable: "courts",
  dispatchNow: "courts",
  simulateOnCourt: "courts",
  updateSettings: "play.settings",
  createEvent: "brackets.create",
  setEventSchedule: "brackets.create",
  removeEvent: "brackets.delete",
  updateTournament: "tournament.edit",
  resetDemo: "tournament.delete",
  checkIn: "checkin",
  resetCheckIns: "checkin.reset",
};

export interface Applied {
  state: TournamentState;
  version: number;
  /** The state just before this change (for alerts that compare the two). */
  before?: TournamentState;
  message?: string;
}

/**
 * Applies one client action for a user. Permission checks happen here, not in
 * the browser: the UI only hides buttons, the server decides.
 */
/** A court block from the client: undefined = unchanged, null = any court. */
function checkCourtIds(v: unknown): string[] | null | undefined {
  if (v === undefined || v === null) return v;
  if (!Array.isArray(v) || v.length > 200 || !v.every((c) => isStr(c, 100))) throw new HttpError(400, "Invalid court list.");
  return v as string[];
}

export function applyAction(db: DB, tournamentId: string, user: PublicUser | null, raw: unknown, now = Date.now()): Applied {
  const action = raw as ClientAction;
  if (!action || typeof action !== "object" || typeof action.type !== "string") throw new HttpError(400, "Invalid request.");
  const loaded = loadTournament(db, tournamentId);
  if (!loaded) throw new HttpError(404, "Tournament not found.");
  if (!user) throw new HttpError(401, "Sign in to do that.");

  const roles = rolesIn(db, tournamentId, user.id);
  const playerId = linkedPlayerId(db, tournamentId, user.id);
  const perm = ACTION_PERM[action.type];
  if (!perm) throw new HttpError(400, "Unknown action.");
  if (!can(roles, perm)) {
    if (!roles.length) throw new HttpError(403, "Link your account to your player profile first (use the claim code from the director).");
    throw new HttpError(403, roles.every((r) => r === "player") ? "Only tournament directors can do that." : "Your role in this tournament can't do that. Ask the Tournament Director.");
  }
  // Whether results change players' ratings is the Tournament Director's call, not desk staff's.
  if (action.type === "updateSettings" && (action.settings as Partial<Settings> | undefined)?.countsForOrs !== undefined && !can(roles, "tournament.edit"))
    throw new HttpError(403, "Only the Tournament Director can change whether matches count toward ORS.");

  // The random scores button is for trying out the demo, never for a real event.
  if (action.type === "simulateOnCourt" && tournamentId !== DEMO_TOURNAMENT_ID) throw new HttpError(400, "Random scores only work in the demo tournament.");

  // On scores, someone who can enter any score acts as staff; a player acts for their own team.
  // Everything else was allowed above by a staff role.
  const actor: Actor | null = perm !== "scores.own" || can(roles, "scores.any")
    ? { role: "director", name: user.name }
    : playerId
      ? { role: "player", playerId, name: loaded.state.players[playerId]?.name ?? user.name }
      : null;
  if (!actor) throw new HttpError(403, "Link your account to your player profile first (use the claim code from the director).");

  const s = loaded.state;
  const match = (id: unknown) => {
    if (!isStr(id, 100) || !s.matches[id]) throw new HttpError(404, "Match not found.");
    return id;
  };
  const engine = (res: { ok: true; state: TournamentState } | { ok: false; error: string }) => {
    if (!res.ok) throw new HttpError(400, res.error);
    return res.state;
  };

  let next: TournamentState;
  let message: string | undefined;
  switch (action.type) {
    case "submitScore":
      next = engine(submitScore(s, match(action.matchId), checkGames(action.games), actor, now));
      break;
    case "confirmScore":
      next = engine(confirmScore(s, match(action.matchId), actor));
      break;
    case "disputeScore":
      next = engine(disputeScore(s, match(action.matchId), actor, typeof action.note === "string" ? action.note.slice(0, 300) : ""));
      break;
    case "clearResult":
      next = clearResult(s, match(action.matchId));
      break;
    case "assignCourt": {
      if (!s.courts.some((c) => c.id === action.courtId)) throw new HttpError(404, "Court not found.");
      next = engine(assignCourt(s, match(action.matchId), action.courtId, now));
      break;
    }
    case "unassignCourt":
      next = unassignCourt(s, match(action.matchId));
      break;
    case "placeOnCourt": {
      if (!isStr(action.courtId, 100)) throw new HttpError(404, "Court not found.");
      const res = placeOnCourt(s, match(action.matchId), action.courtId, now);
      if (!res.ok) throw new HttpError(400, res.error);
      next = res.state;
      message = res.message;
      break;
    }
    case "setCourtAvailable":
      if (!s.courts.some((c) => c.id === action.courtId)) throw new HttpError(404, "Court not found.");
      next = setCourtAvailable(s, action.courtId, !!action.available);
      break;
    case "updateSettings":
      next = { ...s, settings: checkSettings(action.settings, s.settings) };
      break;
    case "checkIn": {
      const ids = action.playerIds;
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || !ids.every((id) => isStr(id, 100))) throw new HttpError(400, "Pick who to check in.");
      if (ids.some((id) => !s.players[id])) throw new HttpError(404, "Player not found.");
      next = setCheckedIn(dropOldCheckIns(s, now), ids, action.checkedIn !== false, now);
      const names = ids.map((id) => s.players[id].name).join(" & ");
      message = action.checkedIn !== false ? `${names} checked in` : `${names} no longer checked in`;
      break;
    }
    case "resetCheckIns":
      next = resetCheckIns(s);
      db.prepare("DELETE FROM self_checkins WHERE tournament_id = ?").run(tournamentId);
      message = "Check-ins cleared";
      break;
    case "dispatchNow": {
      const d = dispatch(s, now);
      next = d.state;
      message = d.assigned.length ? `Called ${d.assigned.length} match${d.assigned.length > 1 ? "es" : ""}` : "No match could be called";
      break;
    }
    case "createEvent": {
      const input = checkNewEvent(action.input);
      if (input.callFrom) input.startsAt = startLabel(input.callFrom, timeZoneOf(s));
      let id = slug(input.name);
      while (s.events.some((e) => e.id === id)) id += "-2";
      // Match names to existing players, create the rest.
      const byName = new Map(Object.values(s.players).map((p) => [p.name.toLowerCase(), p.id]));
      const newPlayers: Player[] = [];
      const entries = input.teams.map((names) =>
        names.map((n) => {
          const existing = byName.get(n.toLowerCase());
          if (existing) return existing;
          const pid = `p-${slug(n)}-${randomBytes(3).toString("hex")}`;
          newPlayers.push({ id: pid, name: n });
          byName.set(n.toLowerCase(), pid);
          return pid;
        }),
      );
      for (const e of entries) if (new Set(e).size !== e.length) throw new HttpError(400, "A team can't list the same player twice.");
      const { teams, courtIds, ...cfg } = input;
      void teams;
      next = addEvent(addPlayers(s, newPlayers), { ...cfg, id }, entries);
      if (courtIds?.length) next = engine(setEventSchedule(next, id, { courtIds }));
      message = id; // client navigates to the new event
      break;
    }
    case "removeEvent":
      if (!s.events.some((e) => e.id === action.eventId)) throw new HttpError(404, "Bracket not found.");
      next = removeEvent(s, action.eventId);
      break;
    case "setEventSchedule": {
      if (!isStr(action.eventId, 100)) throw new HttpError(404, "Bracket not found.");
      const callFrom = action.startNow ? now : action.callFrom === undefined ? undefined : checkCallFrom(action.callFrom);
      next = engine(
        setEventSchedule(s, action.eventId, {
          callFrom,
          startsAt: callFrom === undefined ? undefined : callFrom ? startLabel(callFrom, timeZoneOf(s)) : "",
          paused: action.startNow ? false : action.paused === undefined ? undefined : !!action.paused,
          courtIds: checkCourtIds(action.courtIds),
        }),
      );
      break;
    }
    case "simulateOnCourt": {
      const r = finishOnCourt(s, now);
      next = r.state;
      message = `Entered random scores for ${r.count} match${r.count === 1 ? "" : "es"}`;
      break;
    }
    case "updateTournament":
      next = updateTournamentInfo(s, checkTournamentInput(action.input, true));
      break;
    case "resetDemo":
      if (tournamentId !== DEMO_TOURNAMENT_ID) throw new HttpError(400, "Only the demo tournament can be reset.");
      next = { ...buildDemo(now), id: tournamentId };
      break;
    default:
      throw new HttpError(400, "Unknown action.");
  }

  next = settle(next, now);
  const zoneChanged = timeZoneOf(next) !== timeZoneOf(s);
  const version = zoneChanged
    ? tx(db, () => {
        moveRegistrationTimes(db, tournamentId, s, timeZoneOf(next));
        return saveTournament(db, tournamentId, next, loaded.version);
      })
    : saveTournament(db, tournamentId, next, loaded.version);
  if (next.players !== loaded.state.players) ensureClaimCodes(db, next); // states are never edited in place, so same object = same players
  return { state: next, version, message, before: loaded.state };
}

export function audit(db: DB, tournamentId: string, userId: string | null, action: unknown, error: string | null) {
  db.prepare("INSERT INTO audit_log (tournament_id, user_id, action_json, ok, error, at) VALUES (?, ?, ?, ?, ?, ?)").run(
    tournamentId,
    userId,
    JSON.stringify(action ?? null).slice(0, 10_000),
    error ? 0 : 1,
    error,
    Date.now(),
  );
}

/** Tournaments with nothing left to play, by the version they were at (the background step skips them until they change). */
const doneCaches = new WeakMap<DB, Map<string, number>>();
const QUIET = new Set(["final", "bye", "skipped"]);

/** True when the background step found nothing left to play here and the tournament hasn't changed since. */
export function tournamentIsDone(db: DB, tournamentId: string): boolean {
  const at = doneCaches.get(db)?.get(tournamentId);
  if (at === undefined) return false;
  const v = stmt(db, "SELECT version FROM tournaments INDEXED BY tournaments_meta WHERE id = ?").get(tournamentId) as { version: number } | undefined;
  return v?.version === at;
}

/** Background step: auto-confirm scores and fill free courts. Returns new version if anything changed. */
export function tick(db: DB, tournamentId: string, now = Date.now()): Applied | null {
  let done = doneCaches.get(db);
  if (!done) doneCaches.set(db, (done = new Map()));
  const v = stmt(db, "SELECT version FROM tournaments INDEXED BY tournaments_meta WHERE id = ?").get(tournamentId) as { version: number } | undefined;
  if (!v || done.get(tournamentId) === v.version) return null;
  // Finished tournaments are read without caching, so they don't push out the ones being played.
  const loaded = loadTournament(db, tournamentId, { keep: false });
  if (!loaded) return null;
  const next = settle(loaded.state, now);
  if (next === loaded.state) {
    if (new Resolver(loaded.state).allMatches().every((m) => QUIET.has(m.status))) done.set(tournamentId, loaded.version);
    return null;
  }
  return { state: next, version: saveTournament(db, tournamentId, next, loaded.version), before: loaded.state };
}
