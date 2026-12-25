import { randomUUID } from "node:crypto";
import type { AdminApplication, ApplicationStatus, ClubBrand, DirectorApplication, PublicUser } from "../src/shared/api";
import { CLUB_COLORS } from "../src/shared/clubs";
import { addClubRoles, clubDirectors, clubRolesOf, insertClub } from "./clubs";
import { isEmailVerified } from "./auth";
import { tx, type DB } from "./db";
import { HttpError, siteRoleOf } from "./tournaments";

// Becoming a Tournament Director. Every account starts as a player/spectator.
// Someone who wants to run events applies, for a new club or one already here,
// and the site owner answers. A yes makes them Tournament Director of that club
// (starting it if it's new); from there they give their own members roles
// (see clubs.ts).

/** Most applications one account can send in 30 days, answered or not. */
const MAX_PER_MONTH = 3;
const MONTH = 30 * 86_400_000;

type Row = {
  id: string;
  user_id: string;
  club_id: string | null;
  club_name: string;
  about: string;
  status: ApplicationStatus;
  note: string;
  created_at: number;
  decided_at: number | null;
};

function clubOf(db: DB, id: string | null): (ClubBrand & { id: string }) | null {
  if (!id) return null;
  return (db.prepare("SELECT id, slug, name, color, tagline FROM clubs WHERE id = ?").get(id) as (ClubBrand & { id: string }) | undefined) ?? null;
}

function clubIdBySlug(db: DB, slug: unknown): string {
  const row = typeof slug === "string" ? (db.prepare("SELECT id FROM clubs WHERE slug = ?").get(slug) as { id: string } | undefined) : undefined;
  if (!row) throw new HttpError(404, "Club not found.");
  return row.id;
}

function toApplication(db: DB, r: Row): DirectorApplication {
  const club = clubOf(db, r.club_id);
  return {
    id: r.id,
    club: club && { slug: club.slug, name: club.name, color: club.color, tagline: club.tagline },
    clubName: club?.name ?? r.club_name,
    about: r.about,
    status: r.status,
    note: r.note,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  };
}

/** The account's latest application, if it ever sent one. */
export function myApplication(db: DB, userId: string): DirectorApplication | null {
  const r = db.prepare("SELECT * FROM director_applications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(userId) as Row | undefined;
  return r ? toApplication(db, r) : null;
}

/** Clubs to pick from on the form: names only. */
export const clubChoices = (db: DB): { slug: string; name: string }[] =>
  (db.prepare("SELECT slug, name FROM clubs ORDER BY name COLLATE NOCASE").all() as { slug: string; name: string }[]).map((c) => ({ ...c }));

/** Checks the form's answers. Also run before a new account is made, so a bad answer doesn't leave one half set up. */
export function readApplication(db: DB, raw: unknown): { clubId: string | null; name: string; about: string } {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const clubId = b.club ? clubIdBySlug(db, b.club) : null;
  const name = clubId ? clubOf(db, clubId)!.name : typeof b.clubName === "string" ? b.clubName.trim().replace(/\s+/g, " ") : "";
  if (name.length < 2 || name.length > 60) throw new HttpError(400, "Club names need 2 to 60 characters.");
  const about = typeof b.about === "string" ? b.about.trim() : "";
  if (about.length > 1000) throw new HttpError(400, "Keep it under 1,000 characters.");
  return { clubId, name, about };
}

export function applyToDirect(db: DB, userId: string, raw: unknown, now = Date.now()): DirectorApplication {
  const { clubId, name, about } = readApplication(db, raw);
  if (clubId && clubRolesOf(db, clubId, userId).includes("director")) throw new HttpError(409, `You're already a Tournament Director of ${name}.`);
  if (db.prepare("SELECT 1 FROM director_applications WHERE user_id = ? AND status = 'pending'").get(userId)) throw new HttpError(409, "You already have an application waiting for an answer.");
  const recent = (db.prepare("SELECT COUNT(*) AS n FROM director_applications WHERE user_id = ? AND created_at > ?").get(userId, now - MONTH) as { n: number }).n;
  if (recent >= MAX_PER_MONTH) throw new HttpError(429, "You've applied a few times this month. Try again later.");
  db.prepare("INSERT INTO director_applications (id, user_id, club_id, club_name, about, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(randomUUID(), userId, clubId, name, about, now);
  return myApplication(db, userId)!;
}

/** Takes back an application nobody has answered yet. */
export function withdrawApplication(db: DB, userId: string) {
  // Kept as declined, not deleted, so sending and withdrawing over and over still counts toward the limit.
  db.prepare("UPDATE director_applications SET status = 'declined', note = 'You withdrew this application.', decided_at = ?, decided_by = ? WHERE user_id = ? AND status = 'pending'").run(
    Date.now(),
    userId,
    userId,
  );
}

// ---- Site owner ----

function ownerOnly(db: DB, actorId: string) {
  if (siteRoleOf(db, actorId) !== "owner") throw new HttpError(403, "Only the site owner can do that.");
}

export const pendingCount = (db: DB): number => (db.prepare("SELECT COUNT(*) AS n FROM director_applications WHERE status = 'pending'").get() as { n: number }).n;

/**
 * Every application waiting for an answer, by when it was sent: first to apply comes first.
 * needsEmail: this site sends email, so people must confirm their address before a yes.
 */
export function pendingApplications(db: DB, actorId: string, needsEmail = false): AdminApplication[] {
  ownerOnly(db, actorId);
  const rows = db
    .prepare("SELECT a.*, u.name AS userName, u.email AS userEmail, u.email_verified_at AS verifiedAt FROM director_applications a JOIN users u ON u.id = a.user_id WHERE a.status = 'pending' ORDER BY a.created_at, a.rowid")
    .all() as (Row & { userName: string; userEmail: string; verifiedAt: number | null })[];
  return rows.map((r) => ({ ...toApplication(db, r), user: { id: r.user_id, name: r.userName, email: r.userEmail }, emailConfirmed: !needsEmail || r.verifiedAt != null, directors: r.club_id ? clubDirectors(db, r.club_id) : [] }));
}

/**
 * Answers an application. Approving makes them Tournament Director of the club
 * they asked for, or of the one the owner picked instead ("club": a slug, or
 * null to start the new club they named).
 */
export function decideApplication(
  db: DB,
  actorId: string,
  id: unknown,
  raw: unknown,
  needsEmail = false,
  now = Date.now(),
): { application: DirectorApplication; user: Pick<PublicUser, "id" | "name" | "email"> } {
  ownerOnly(db, actorId);
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof b.approve !== "boolean") throw new HttpError(400, "Approve or decline?");
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (note.length > 500) throw new HttpError(400, "Keep the note under 500 characters.");
  const row = db.prepare("SELECT * FROM director_applications WHERE id = ?").get(String(id)) as Row | undefined;
  if (!row) throw new HttpError(404, "Application not found.");
  if (row.status !== "pending") throw new HttpError(409, "This application has already been answered.");
  if (b.approve && needsEmail && !isEmailVerified(db, row.user_id)) throw new HttpError(409, "They haven't confirmed their email yet. You can approve them once they do.");
  let clubId = b.club === undefined ? row.club_id : b.club === null ? null : clubIdBySlug(db, b.club);
  tx(db, () => {
    if (b.approve && clubId) addClubRoles(db, clubId, row.user_id, ["director"], now);
    else if (b.approve) clubId = clubIdBySlug(db, insertClub(db, row.user_id, { name: row.club_name, color: CLUB_COLORS[0] }, now).slug);
    db.prepare("UPDATE director_applications SET status = ?, note = ?, club_id = ?, decided_at = ?, decided_by = ? WHERE id = ?").run(
      b.approve ? "approved" : "declined",
      note,
      clubId,
      now,
      actorId,
      row.id,
    );
  });
  const user = db.prepare("SELECT id, name, email FROM users WHERE id = ?").get(row.user_id) as { id: string; name: string; email: string };
  return { application: toApplication(db, { ...row, status: b.approve ? "approved" : "declined", note, club_id: clubId, decided_at: now }), user: { ...user } };
}

/** Confirmed addresses of the site's owners, to tell them someone applied. */
export const ownerAddresses = (db: DB): string[] =>
  (db.prepare("SELECT email FROM users WHERE site_role = 'owner' AND email_verified_at IS NOT NULL AND deleted_at IS NULL").all() as { email: string }[]).map((r) => r.email);
