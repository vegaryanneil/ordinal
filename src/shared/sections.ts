import type { TournamentSummary } from "./api";
import { timingOf, type TournamentTiming } from "./dates";
import { todayAt } from "./timezones";

export interface Section {
  key: string;
  title: string;
  items: { t: TournamentSummary; timing: TournamentTiming }[];
  collapsed?: boolean;
}

/**
 * Splits the list by date first, then by whether you're in it:
 *
 *   Your active tournaments   in progress today, and you're registered, linked as a player, or on staff
 *   Playing right now         every other tournament in progress today
 *   Completed tournaments     finished, and you played in it (registered or linked as a player)
 *   Upcoming tournaments      not started yet (yours included, marked), then ones with no dates
 *   Past tournaments          every other finished tournament (including ones you only ran as staff)
 *
 * A tournament is only ever "active" or "playing" on the days it runs: one
 * you're registered for next month is upcoming until its first day.
 * "Today" is the day where each tournament is played.
 * Lists of what's on now or next run soonest first; finished ones, most recent first.
 */
/**
 * My tournaments: only ones you're in (registered, linked as a player, on staff) or
 * follow on this device, split into Happening now, Coming up and Past.
 */
export function myTournamentSections(list: TournamentSummary[], followed: ReadonlySet<string>, today?: string): Section[] {
  type Row = { t: TournamentSummary; timing: TournamentTiming };
  const rows: Row[] = list
    .filter((t) => t.entered || !!t.role || followed.has(t.id))
    .map((t) => ({ t, timing: timingOf(t.startDate, t.endDate, today ?? todayAt(t.timeZone)) }));
  const soonest = (a: Row, b: Row) => (a.t.startDate ?? "9999").localeCompare(b.t.startDate ?? "9999") || a.t.name.localeCompare(b.t.name);
  const latest = (a: Row, b: Row) => (b.t.endDate ?? "").localeCompare(a.t.endDate ?? "") || a.t.name.localeCompare(b.t.name);
  return [
    { key: "now", title: "Happening now", items: rows.filter((r) => r.timing === "in_progress").sort(soonest) },
    { key: "upcoming", title: "Coming up", items: rows.filter((r) => r.timing === "upcoming" || r.timing === "unscheduled").sort(soonest) },
    { key: "past", title: "Past", items: rows.filter((r) => r.timing === "completed").sort(latest), collapsed: true },
  ].filter((s) => s.items.length > 0);
}

export function sectionTournaments(list: TournamentSummary[], today?: string): Section[] {
  type Row = { t: TournamentSummary; timing: TournamentTiming };
  const rows: Row[] = list.map((t) => ({ t, timing: timingOf(t.startDate, t.endDate, today ?? todayAt(t.timeZone)) }));
  const isMine = (r: Row) => r.t.entered || !!r.t.role;
  /** Took part as a player, not just as staff. */
  const played = (r: Row) => r.t.entered || r.t.role === "player";
  const soonest = (a: Row, b: Row) =>
    (a.t.startDate ?? "9999").localeCompare(b.t.startDate ?? "9999") || (a.t.endDate ?? "").localeCompare(b.t.endDate ?? "") || a.t.name.localeCompare(b.t.name);
  const latest = (a: Row, b: Row) =>
    (b.t.endDate ?? "").localeCompare(a.t.endDate ?? "") || (b.t.startDate ?? "").localeCompare(a.t.startDate ?? "") || a.t.name.localeCompare(b.t.name);
  const now = (r: Row) => r.timing === "in_progress";
  const done = (r: Row) => r.timing === "completed";
  const later = (r: Row) => r.timing === "upcoming" || r.timing === "unscheduled";
  return [
    { key: "active", title: "Your active tournaments", items: rows.filter((r) => now(r) && isMine(r)).sort(soonest) },
    { key: "playing", title: "Playing right now", items: rows.filter((r) => now(r) && !isMine(r)).sort(soonest) },
    { key: "completed", title: "Completed tournaments", items: rows.filter((r) => done(r) && played(r)).sort(latest) },
    { key: "upcoming", title: "Upcoming tournaments", items: rows.filter(later).sort(soonest) },
    { key: "past", title: "Past tournaments", items: rows.filter((r) => done(r) && !played(r)).sort(latest), collapsed: true },
  ].filter((s) => s.items.length > 0);
}
