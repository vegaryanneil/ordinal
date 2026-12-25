import { randomInt } from "node:crypto";
import { setCheckedIn } from "../src/engine/checkin";
import { Resolver } from "../src/engine/resolve";
import type { TournamentEvent, TournamentState } from "../src/engine/types";
import type { CheckInCode, SelfCheckIn, UndrawnCheckIn } from "../src/shared/api";
import { isIsoDate, playDay, weekdayOf } from "../src/shared/dates";
import { timeZoneOf } from "../src/shared/timezones";
import type { DB } from "./db";
import { HttpError, linkedPlayerId, loadTournament, mutateTournament, tournamentDates, type Applied } from "./tournaments";

// Players checking themselves in. Each tournament has one 5-digit code per day,
// made the first time it's needed and shown only to staff. Someone at the venue
// reads it off the desk's sign and types it in, on the day their bracket starts
// and on later days while they're still in it. Check-ins last one day.
//
// Days are the venue's days of play (3 AM to 3 AM), not the server's, which runs on UTC.

/** Today at the venue. */
export const venueDay = (s: TournamentState, now: number) => playDay(now, timeZoneOf(s));

interface Range {
  startDate: string | null;
  endDate: string | null;
}
interface Start {
  name: string;
  startsAt: string;
  callFrom?: number | null;
}

/**
 * Whether a bracket starts on this day. Its start time decides; without one,
 * a label like "Sat 8:00 AM"; without either, any day of the tournament.
 */
export function startsOn(b: Start, day: string, dates: Range, zone: string): boolean {
  if (b.callFrom) return playDay(b.callFrom, zone) === day;
  if (!dates.startDate || day < dates.startDate || day > (dates.endDate ?? dates.startDate)) return false;
  const label = /^(sun|mon|tue|wed|thu|fri|sat)/i.exec(b.startsAt)?.[1].toLowerCase();
  return !label || label === weekdayOf(day);
}

const DAY = 24 * 3_600_000;
const FINISHED = new Set(["final", "bye", "skipped"]);

/** The day a drawn bracket starts; the tournament's first day if nothing says. */
function startDay(b: Start, dates: Range, zone: string): string | null {
  if (b.callFrom || !dates.startDate) return b.callFrom ? playDay(b.callFrom, zone) : null;
  const last = dates.endDate ?? dates.startDate;
  for (let d = dates.startDate; d <= last; d = new Date(Date.parse(d) + DAY).toISOString().slice(0, 10)) if (startsOn(b, d, dates, zone)) return d;
  return null;
}

/** Whether a bracket still has matches to play: any at all, or for one team, any it could be in. */
function stillPlaying(s: TournamentState, eventId: string, teamId?: string): boolean {
  const r = new Resolver(s);
  const left = r.allMatches().filter((m) => m.def.eventId === eventId && !FINISHED.has(m.status));
  if (!teamId) return left.length > 0;
  // While pools are still going, nobody knows yet who moves on.
  return left.some((m) => m.teamA === teamId || m.teamB === teamId || (m.def.bracket === "POOL" && s.events.find((e) => e.id === eventId)!.stageIds.length > 1));
}

/** Whether a drawn bracket is played on this day: it starts then, or it started earlier, isn't over, and the tournament is still on. */
function playedOn(e: TournamentEvent, c: { s: TournamentState; day: string; zone: string; dates: Range }, teamId?: string): boolean {
  const start = startDay(e, c.dates, c.zone);
  if (!start || start >= c.day) return start === c.day;
  return c.day <= (c.dates.endDate ?? start) && stillPlaying(c.s, e.id, teamId);
}

function context(db: DB, tid: string, now: number) {
  const t = loadTournament(db, tid, { keep: false });
  if (!t) throw new HttpError(404, "Tournament not found.");
  const row = db.prepare("SELECT created_at FROM tournaments WHERE id = ?").get(tid) as { created_at: number };
  return { s: t.state, day: venueDay(t.state, now), zone: timeZoneOf(t.state), dates: tournamentDates(t.state, row.created_at) };
}
type Context = ReturnType<typeof context>;

const undrawn = "SELECT d.name, d.starts_at AS startsAt, d.call_from AS callFrom FROM divisions d";

/** Names of this person's brackets that are played today. Waitlisted and withdrawn teams don't count. */
function myBracketsToday(db: DB, tid: string, userId: string, c: Context): string[] {
  const pid = linkedPlayerId(db, tid, userId);
  const teams = pid ? Object.values(c.s.teams).filter((t) => t.playerIds.includes(pid)) : [];
  const divisions = db
    .prepare(
      `${undrawn} JOIN entries e ON e.division_id = d.id JOIN entry_members m ON m.entry_id = e.id
       WHERE d.tournament_id = ? AND d.status != 'drawn' AND e.state = 'active' AND m.user_id = ? AND m.status = 'accepted' ORDER BY d.created_at`,
    )
    .all(tid, userId) as unknown as Start[];
  return [
    ...c.s.events.filter((e) => teams.some((t) => t.eventId === e.id && playedOn(e, c, t.id))),
    ...divisions.filter((d) => startsOn(d, c.day, c.dates, c.zone)),
  ].map((b) => b.name);
}

/** When a person checked in today, or null. Before their bracket is drawn there's no player record yet, so it's kept aside. */
function checkedInAt(db: DB, tid: string, userId: string, c: Context): number | null {
  const pid = linkedPlayerId(db, tid, userId);
  const player = pid ? c.s.players[pid] : undefined;
  if (player) return player.checkedInAt && playDay(player.checkedInAt, c.zone) === c.day ? player.checkedInAt : null;
  return earlyCheckIn(db, tid, userId, c.day);
}

export function earlyCheckIn(db: DB, tid: string, userId: string, day: string): number | null {
  const r = db.prepare("SELECT at FROM self_checkins WHERE tournament_id = ? AND user_id = ? AND day = ?").get(tid, userId, day) as { at: number } | undefined;
  return r?.at ?? null;
}

/** Tournaments this person plays in today. */
export function mySelfCheckIns(db: DB, userId: string, now = Date.now()): SelfCheckIn[] {
  const rows = db
    .prepare(
      `SELECT tournament_id AS id FROM player_links WHERE user_id = ?
       UNION SELECT d.tournament_id FROM entry_members m JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
       WHERE m.user_id = ? AND m.status = 'accepted' AND e.state = 'active'`,
    )
    .all(userId, userId) as { id: string }[];
  return rows.flatMap(({ id }) => {
    const c = context(db, id, now);
    const brackets = myBracketsToday(db, id, userId, c);
    return brackets.length ? [{ tournamentId: id, brackets, checkedInAt: checkedInAt(db, id, userId, c) }] : [];
  });
}

/** Today's code, made the first time it's asked for. Two desks asking at once get the same one. */
function codeFor(db: DB, tid: string, day: string): string {
  db.prepare("INSERT OR IGNORE INTO checkin_codes (tournament_id, day, code) VALUES (?, ?, ?)").run(tid, day, String(randomInt(10_000, 100_000)));
  return (db.prepare("SELECT code FROM checkin_codes WHERE tournament_id = ? AND day = ?").get(tid, day) as { code: string }).code;
}

/** People signed up for a bracket that starts today and isn't drawn yet, unless they're already a player here through another bracket. */
function signedUpToday(db: DB, tid: string, c: Context): UndrawnCheckIn[] {
  const rows = db
    .prepare(
      `SELECT d.name, d.starts_at AS startsAt, d.call_from AS callFrom, u.id AS userId, u.name AS person, l.player_id AS playerId, k.at
       FROM divisions d JOIN entries e ON e.division_id = d.id JOIN entry_members m ON m.entry_id = e.id JOIN users u ON u.id = m.user_id
       LEFT JOIN player_links l ON l.tournament_id = d.tournament_id AND l.user_id = u.id
       LEFT JOIN self_checkins k ON k.tournament_id = d.tournament_id AND k.user_id = u.id AND k.day = ?
       WHERE d.tournament_id = ? AND d.status != 'drawn' AND e.state = 'active' AND m.status = 'accepted' ORDER BY u.name, d.created_at`,
    )
    .all(c.day, tid) as unknown as (Start & { userId: string; person: string; playerId: string | null; at: number | null })[];
  const out = new Map<string, UndrawnCheckIn>();
  for (const r of rows) {
    if ((r.playerId && c.s.players[r.playerId]) || !startsOn(r, c.day, c.dates, c.zone)) continue;
    const one = out.get(r.userId) ?? { userId: r.userId, name: r.person, brackets: [], checkedInAt: r.at };
    one.brackets.push(r.name);
    out.set(r.userId, one);
  }
  return [...out.values()];
}

/** Staff checking in (or undoing) someone whose bracket isn't drawn yet. Drawn players use the checkIn action. */
export function checkInUndrawn(db: DB, tid: string, userId: unknown, on: boolean, now = Date.now()): CheckInCode {
  const c = context(db, tid, now);
  const who = signedUpToday(db, tid, c).find((p) => p.userId === userId);
  if (!who) throw new HttpError(404, "That person isn't signed up for a bracket that starts today, or it was just drawn. Refresh the list.");
  if (!on) db.prepare("DELETE FROM self_checkins WHERE tournament_id = ? AND user_id = ? AND day = ?").run(tid, who.userId, c.day);
  else db.prepare("INSERT OR IGNORE INTO self_checkins (tournament_id, user_id, day, at) VALUES (?, ?, ?, ?)").run(tid, who.userId, c.day, now);
  return staffCode(db, tid, now);
}

/** For staff: today's code if there's play today, otherwise the next day there will be one. */
export function staffCode(db: DB, tid: string, now = Date.now()): CheckInCode {
  const c = context(db, tid, now);
  const waiting = db.prepare(`${undrawn} WHERE d.tournament_id = ? AND d.status != 'drawn'`).all(tid) as unknown as Start[];
  const all: Start[] = [...c.s.events, ...waiting];
  const undrawnToday = signedUpToday(db, tid, c);
  if (c.s.events.some((e) => playedOn(e, c)) || waiting.some((d) => startsOn(d, c.day, c.dates, c.zone))) return { day: c.day, code: codeFor(db, tid, c.day), nextDay: null, undrawn: undrawnToday };
  const later = [...all.flatMap((b) => (b.callFrom ? [playDay(b.callFrom, c.zone)] : [])), ...(all.length && isIsoDate(c.dates.startDate) ? [c.dates.startDate] : [])];
  return { day: c.day, code: null, nextDay: later.filter((d) => d > c.day).sort()[0] ?? null, undrawn: undrawnToday };
}

/** Checks the signed-in player in with the day's code. `applied` is set when the tournament changed. */
export function selfCheckIn(db: DB, tid: string, userId: string, code: unknown, now = Date.now()): { entry: SelfCheckIn; applied: Applied | null } {
  const c = context(db, tid, now);
  const brackets = myBracketsToday(db, tid, userId, c);
  if (!brackets.length) throw new HttpError(403, "You can check in on the days you play here.");
  const done = checkedInAt(db, tid, userId, c);
  if (done) return { entry: { tournamentId: tid, brackets, checkedInAt: done }, applied: null };
  const clean = typeof code === "string" ? code.replace(/\s/g, "") : "";
  if (!/^\d{5}$/.test(clean)) throw new HttpError(400, "Enter the 5-digit code from the check-in desk.");
  if (clean !== codeFor(db, tid, c.day)) throw new HttpError(400, "That code isn't right. Use today's code from the check-in desk.");
  const pid = linkedPlayerId(db, tid, userId);
  let applied: Applied | null = null;
  // Cleared first, so a check-in left over from yesterday gets today's time.
  if (pid && c.s.players[pid]) applied = mutateTournament(db, tid, (s) => setCheckedIn(setCheckedIn(s, [pid], false, now), [pid], true, now), now);
  else db.prepare("INSERT OR REPLACE INTO self_checkins (tournament_id, user_id, day, at) VALUES (?, ?, ?, ?)").run(tid, userId, c.day, now);
  return { entry: { tournamentId: tid, brackets, checkedInAt: now }, applied };
}
