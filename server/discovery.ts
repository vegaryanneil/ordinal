import { randomBytes } from "node:crypto";
import { formatAddress } from "../src/shared/address";
import { bracketKind } from "../src/shared/achievements";
import type { ClubBrand, ClubCard, DiscoverDivision, DiscoverEvent } from "../src/shared/api";
import { timingOf } from "../src/shared/dates";
import { todayAt } from "../src/shared/timezones";
import type { Eligibility } from "../src/shared/eligibility";
import { stmt, type DB } from "./db";
import { emails, sendQuietly, type Mailer } from "./mail";
import { getSettings } from "./registration";
import { HttpError, listTournaments, listTournamentVersions, loadTournament, tournamentCore } from "./tournaments";

// Player discovery: the public event finder, and following clubs so players hear
// when a club opens registration for a new tournament.

type ClubRow = { id: string; slug: string; name: string; color: string; tagline: string };
const brand = (r: ClubRow): ClubBrand => ({ slug: r.slug, name: r.name, color: r.color, tagline: r.tagline });

interface DivisionRow {
  id: string;
  name: string;
  team_size: number;
  fee_cents: number;
  max_teams: number;
  status: "open" | "closed" | "drawn";
  event_id: string | null;
  eligibility_json: string | null;
}

/** Every tournament with what a player needs to choose one: dates, place, divisions, skill and age limits, price, spots. */
export function discoverEvents(db: DB): DiscoverEvent[] {
  const held = stmt(db, "SELECT COUNT(*) AS n FROM entries WHERE division_id = ? AND (state = 'active' OR (state = 'waitlisted' AND offer_expires_at IS NOT NULL))");
  const versions = new Map(listTournamentVersions(db).map((r) => [r.id, r]));
  return listTournaments(db, undefined).map((t) => {
    const v = versions.get(t.id)!;
    const core = tournamentCore(db, t.id, v.version, v.createdAt);
    const settings = getSettings(db, t.id);
    const rows = stmt(db, "SELECT id, name, team_size, fee_cents, max_teams, status, event_id, eligibility_json FROM divisions WHERE tournament_id = ? ORDER BY created_at").all(
      t.id,
    ) as unknown as DivisionRow[];
    const divisions: DiscoverDivision[] = rows.map((d) => {
      const rules = d.eligibility_json ? (JSON.parse(d.eligibility_json) as Eligibility) : null;
      return {
        name: d.name,
        kind: bracketKind(d.team_size, d.name),
        feeCents: d.fee_cents,
        spotsLeft: d.status === "drawn" ? null : Math.max(0, d.max_teams - (held.get(d.id) as { n: number }).n),
        status: d.status,
        minRating: rules?.skill?.min ?? null,
        maxRating: rules?.skill?.max ?? null,
        minAge: rules?.age?.min ?? null,
        maxAge: rules?.age?.max ?? null,
      };
    });
    // Brackets made by hand (not from a registration division) still tell players what's played.
    const fromDivisions = new Set(rows.map((d) => d.event_id).filter(Boolean));
    for (const ev of core?.events ?? []) {
      if (fromDivisions.has(ev.id)) continue;
      divisions.push({ name: ev.name, kind: bracketKind(ev.teamSize, ev.name), feeCents: 0, spotsLeft: null, status: "drawn", minRating: null, maxRating: null, minAge: null, maxAge: null });
    }
    return {
      id: t.id,
      name: t.name,
      venue: t.venue,
      address: t.address,
      timeZone: t.timeZone,
      flyer: t.flyer,
      dates: t.dates,
      startDate: t.startDate,
      endDate: t.endDate,
      club: t.club,
      registrationOpen: t.registrationOpen,
      currency: settings.currency,
      entryFeeCents: settings.entryFeeCents,
      players: t.players,
      divisions,
      isDemo: t.isDemo,
    };
  });
}

// ---- Following clubs ----

function clubRow(db: DB, slug: unknown): ClubRow {
  const row = typeof slug === "string" ? (db.prepare("SELECT id, slug, name, color, tagline FROM clubs WHERE slug = ?").get(slug) as ClubRow | undefined) : undefined;
  if (!row) throw new HttpError(404, "Club not found.");
  return row;
}

/** Every club, with follower counts and whether this person follows it. */
export function listClubs(db: DB, userId: string | undefined, today?: string): ClubCard[] {
  const clubs = db.prepare("SELECT id, slug, name, color, tagline FROM clubs ORDER BY name").all() as ClubRow[];
  const followers = db.prepare("SELECT COUNT(*) AS n FROM club_follows WHERE club_id = ?");
  const mine = new Set(userId ? (db.prepare("SELECT club_id FROM club_follows WHERE user_id = ?").all(userId) as { club_id: string }[]).map((r) => r.club_id) : []);
  const byClub = new Map<string, number>();
  for (const t of listTournaments(db, undefined)) {
    if (!t.club || timingOf(t.startDate, t.endDate, today ?? todayAt(t.timeZone)) === "completed") continue;
    byClub.set(t.club.slug, (byClub.get(t.club.slug) ?? 0) + 1);
  }
  return clubs.map((c) => ({
    ...brand(c),
    followers: (followers.get(c.id) as { n: number }).n,
    following: mine.has(c.id),
    upcoming: byClub.get(c.slug) ?? 0,
  }));
}

export function setFollowClub(db: DB, userId: string, slug: unknown, follow: boolean, now = Date.now()) {
  const club = clubRow(db, slug);
  if (follow) db.prepare("INSERT INTO club_follows (club_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(club.id, userId, now);
  else db.prepare("DELETE FROM club_follows WHERE club_id = ? AND user_id = ?").run(club.id, userId);
  return { following: follow, followers: (db.prepare("SELECT COUNT(*) AS n FROM club_follows WHERE club_id = ?").get(club.id) as { n: number }).n };
}

/** The club an email's unsubscribe link is for; null once it's been used (or was never valid). */
export function clubForUnsubscribe(db: DB, token: string): string | null {
  const r = db.prepare("SELECT c.name FROM club_follows f JOIN clubs c ON c.id = f.club_id WHERE f.unsubscribe_token = ?").get(token) as { name: string } | undefined;
  return r?.name ?? null;
}

/** Stops a club's emails. Doing it twice is fine. */
export function unsubscribeFromClub(db: DB, token: string) {
  db.prepare("DELETE FROM club_follows WHERE unsubscribe_token = ?").run(token);
}

export function followedClubs(db: DB, userId: string): ClubBrand[] {
  return (
    db.prepare("SELECT c.id, c.slug, c.name, c.color, c.tagline FROM club_follows f JOIN clubs c ON c.id = f.club_id WHERE f.user_id = ? ORDER BY c.name").all(userId) as ClubRow[]
  ).map(brand);
}

/**
 * Registration just opened for one of a club's tournaments: email the club's
 * followers (confirmed addresses only). Sent once per tournament, however
 * often registration is closed and opened again.
 */
export function announceRegistration(db: DB, mail: Mailer | null, baseUrl: string, tid: string, now = Date.now()): number {
  const t = db.prepare("SELECT t.club_id, c.name AS club, c.slug FROM tournaments t JOIN clubs c ON c.id = t.club_id WHERE t.id = ?").get(tid) as
    | { club_id: string; club: string; slug: string }
    | undefined;
  if (!t || !mail || !getSettings(db, tid).open) return 0;
  const first = db.prepare("INSERT INTO club_alerts (tournament_id, kind, sent_at) VALUES (?, 'registration_open', ?) ON CONFLICT DO NOTHING").run(tid, now);
  if (first.changes !== 1) return 0;
  const state = loadTournament(db, tid)?.state;
  if (!state) return 0;
  const followers = db
    .prepare("SELECT u.id, u.email, u.name, f.unsubscribe_token AS token FROM club_follows f JOIN users u ON u.id = f.user_id WHERE f.club_id = ? AND u.email_verified_at IS NOT NULL")
    .all(t.club_id) as { id: string; email: string; name: string; token: string | null }[];
  const divisions = (db.prepare("SELECT name FROM divisions WHERE tournament_id = ? AND status = 'open' ORDER BY created_at").all(tid) as { name: string }[]).map((d) => d.name);
  const saveToken = db.prepare("UPDATE club_follows SET unsubscribe_token = ? WHERE club_id = ? AND user_id = ?");
  for (const f of followers) {
    // The same link in every email, so an old email's still works.
    const token = f.token ?? randomBytes(24).toString("base64url");
    if (!f.token) saveToken.run(token, t.club_id, f.id);
    sendQuietly(
      mail,
      emails.clubNews(f.email, {
        name: f.name,
        club: t.club,
        tournament: state.name,
        when: [state.dates, state.venue, formatAddress(state.address)].filter(Boolean).join(" · "),
        divisions,
        url: `${baseUrl}/t/${encodeURIComponent(tid)}/register`,
        unsubscribeUrl: `${baseUrl}/unsubscribe/${token}`,
      }),
    );
  }
  return followers.length;
}
