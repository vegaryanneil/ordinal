import { DELETED_NAME } from "../src/shared/names";
import { refundsOpen } from "./leagueFees";
import { leagueFeePaid } from "./leagueOrders";
import { stateTimeZone } from "../src/shared/address";
import { timingOf } from "../src/shared/dates";
import { timeZoneOf, todayAt } from "../src/shared/timezones";
import type { AccountDeletionCheck } from "../src/shared/api";
import { tx, type DB } from "./db";
import { HttpError, loadTournament } from "./tournaments";

// Self-serve account deletion.
//
// Deleting an account erases the person: their name, email, password, phone,
// date of birth, DUPR, alerts, sessions, follows and memberships. Two things
// stay, as the Privacy Policy says:
//   - Results already played stay on the event's record under the player's
//     name as the director entered it (the player profile is unlinked from
//     the account, so ratings carry on as a guest rating in that tournament).
//   - Payment and refund records stay for tax and accounting.
// Those records point at the account, so its row is kept as an anonymous
// placeholder ("Deleted account", an address nobody can sign in with) rather
// than removed.
//
// Some things have to be handed over or settled first, so nothing breaks for
// other people: tournaments, clubs and leagues they run alone, and upcoming
// registrations (withdrawing settles refunds the normal way).

const deletedEmail = (userId: string) => `deleted-${userId}@deleted.invalid`;

/** What has to happen before this account can be deleted (empty = it can be deleted now). */
export function deletionBlockers(db: DB, userId: string, today?: string): string[] {
  const out: string[] = [];
  const role = db.prepare("SELECT site_role FROM users WHERE id = ?").get(userId) as { site_role: string | null } | undefined;
  if (!role) throw new HttpError(404, "Account not found.");
  if (role.site_role === "owner") out.push("You're a site owner. Ask another owner to remove your owner role first.");

  // Tournaments still to come or underway that nobody else directs.
  const directing = db
    .prepare(
      `SELECT d.tournament_id AS tid, t.club_id AS clubId FROM tournament_directors d JOIN tournaments t ON t.id = d.tournament_id
       WHERE d.user_id = ? AND d.role = 'director'`,
    )
    .all(userId) as { tid: string; clubId: string | null }[];
  const others = db.prepare("SELECT COUNT(*) AS n FROM tournament_directors WHERE tournament_id = ? AND user_id <> ? AND role = 'director'");
  for (const { tid, clubId } of directing) {
    if (clubId) continue; // the club's directors run it too
    const s = loadTournament(db, tid, { keep: false })?.state;
    if (!s || timingOf(s.startDate || null, s.endDate || s.startDate || null, today ?? todayAt(timeZoneOf(s))) === "completed") continue;
    if ((others.get(tid, userId) as { n: number }).n > 0) continue;
    out.push(`You're the only Tournament Director of ${s.name}. Add another director, or delete the tournament.`);
  }

  // Clubs where they're the only Tournament Director.
  const clubs = db
    .prepare(
      `SELECT c.name FROM club_members m JOIN clubs c ON c.id = m.club_id
       WHERE m.user_id = ? AND instr(',' || m.roles || ',', ',director,') > 0
         AND (SELECT COUNT(*) FROM club_members o WHERE o.club_id = m.club_id AND instr(',' || o.roles || ',', ',director,') > 0 AND o.user_id <> m.user_id) = 0`,
    )
    .all(userId) as { name: string }[];
  for (const c of clubs) out.push(`You're the only Tournament Director of ${c.name}. Ask the site owner to add another first.`);

  // Leagues they organize that are still running.
  const leagues = db.prepare("SELECT name FROM leagues WHERE created_by = ? AND status <> 'closed'").all(userId) as { name: string }[];
  for (const l of leagues) out.push(`You organize ${l.name}. Close the league first.`);

  // Leagues they've paid for that haven't started: leaving refunds the fee.
  const paidLeagues = db.prepare("SELECT l.id, l.name, l.state FROM league_players p JOIN leagues l ON l.id = p.league_id WHERE p.user_id = ?").all(userId) as { id: string; name: string; state: string }[];
  for (const l of paidLeagues)
    if (leagueFeePaid(db, l.id, userId) && refundsOpen(db, l.id, today ?? todayAt(stateTimeZone(l.state)))) out.push(`You paid for ${l.name}, which hasn't started. Leave the league first to get your fee back.`);

  // Upcoming registrations: withdrawing settles refunds and frees the spot (or tells a partner).
  const entries = db
    .prepare(
      `SELECT DISTINCT d.tournament_id AS tid, d.name AS division FROM entry_members m
         JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
       WHERE m.user_id = ? AND m.status = 'accepted' AND e.state IN ('active', 'waitlisted') AND d.status <> 'drawn'`,
    )
    .all(userId) as { tid: string; division: string }[];
  for (const e of entries) {
    const name = loadTournament(db, e.tid, { keep: false })?.state.name ?? "a tournament";
    out.push(`You're registered for ${e.division} at ${name}. Withdraw first (refunds follow the event's policy).`);
  }
  return out;
}

export function deletionCheck(db: DB, userId: string): AccountDeletionCheck {
  return { blockers: deletionBlockers(db, userId) };
}

/**
 * Erases the account (see the top of this file). Throws 409 with the first
 * blocker if anything still has to be handed over or settled.
 */
export function deleteAccount(db: DB, userId: string, now = Date.now()) {
  const blockers = deletionBlockers(db, userId);
  if (blockers.length) throw new HttpError(409, blockers[0]);
  const { email } = db.prepare("SELECT email FROM users WHERE id = ?").get(userId) as { email: string };
  tx(db, () => {
    // Sign-in, contact details and everything about the person.
    db.prepare(
      `UPDATE users SET name = ?, email = ?, password_hash = '', phone = NULL, phone_verified_at = NULL, notify_email = 0, notify_sms = 0, sms_consent_at = NULL,
         email_verified_at = NULL, site_role = NULL, dupr_id = NULL, dupr_doubles = NULL, dupr_singles = NULL, birth_date = NULL, gender = NULL, city = NULL, state = NULL,
         profile_public = 0, deleted_at = ?
       WHERE id = ?`,
    ).run(DELETED_NAME, deletedEmail(userId), now, userId);
    for (const sql of [
      "DELETE FROM sessions WHERE user_id = ?",
      "DELETE FROM email_tokens WHERE user_id = ?",
      "DELETE FROM phone_codes WHERE user_id = ?",
      "DELETE FROM notify_log WHERE user_id = ?",
      "DELETE FROM club_members WHERE user_id = ?",
      "DELETE FROM director_applications WHERE user_id = ?",
      "DELETE FROM club_follows WHERE user_id = ?",
      "DELETE FROM photo_reports WHERE user_id = ?",
      "DELETE FROM profile_photos WHERE user_id = ?",
      "DELETE FROM self_checkins WHERE user_id = ?",
      "DELETE FROM tournament_directors WHERE user_id = ?",
      "DELETE FROM league_players WHERE user_id = ?",
      // The address a partner typed to invite them.
      "UPDATE entry_members SET invite_email = NULL WHERE user_id = ?",
      // Played results stay with the tournament's player; the account is no longer behind them.
      "UPDATE player_links SET user_id = NULL WHERE user_id = ?",
      // Invites they hadn't answered no longer point at them.
      "UPDATE entry_members SET user_id = NULL WHERE user_id = ? AND status <> 'accepted'",
    ])
      db.prepare(sql).run(userId);
    // Invites sent to their address, by a club or a partner.
    db.prepare("DELETE FROM club_invites WHERE lower(email) = lower(?)").run(email);
    db.prepare("UPDATE entry_members SET invite_email = NULL WHERE lower(invite_email) = lower(?)").run(email);
  });
}
