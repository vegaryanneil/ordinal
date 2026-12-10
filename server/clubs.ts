import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ClubBrand, ClubDetail, ClubInviteInfo, ClubMember, ClubRole, MyClub, PendingClubInvite } from "../src/shared/api";
import { CLUB_ROLES } from "../src/shared/clubs";
import type { StaffRole } from "../src/shared/permissions";
import { stmt, tx, type DB } from "./db";
import { HttpError, listTournaments } from "./tournaments";

// Clubs (organizations). Anyone signed in can start a club and becomes its
// Admin. A club's tournaments are run by its members:
//   admin    - club settings, branding, members and invites; Tournament Director on every club tournament
//   director - creates and runs tournaments; Tournament Director on every club tournament
//   staff    - Co-Tournament Director on every club tournament
// Club roles only reach tournaments whose club_id is that club, so one club's
// staff never get powers over another club's events or see its members.

export const MAX_CLUBS_PER_USER = 3;
const INVITE_DAYS = 14;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** The tournament staff role a club role gives on that club's tournaments. */
export const clubStaffRole = (r: ClubRole): StaffRole => (r === "staff" ? "co_director" : "director");

const isClubRole = (v: unknown): v is ClubRole => typeof v === "string" && (CLUB_ROLES as readonly string[]).includes(v);

// ---- Validation ----

export function checkClubInput(v: unknown, partial: boolean): Partial<{ name: string; color: string; tagline: string }> {
  if (!v || typeof v !== "object") throw new HttpError(400, "Invalid request.");
  const b = v as Record<string, unknown>;
  const out: Partial<{ name: string; color: string; tagline: string }> = {};
  if (b.name !== undefined || !partial) {
    const name = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ") : "";
    if (name.length < 2 || name.length > 60) throw new HttpError(400, "Club names need 2 to 60 characters.");
    out.name = name;
  }
  if (b.color !== undefined || !partial) {
    const color = typeof b.color === "string" ? b.color.trim().toLowerCase() : "";
    if (!/^#[0-9a-f]{6}$/.test(color)) throw new HttpError(400, "Pick a club colour.");
    out.color = color;
  }
  if (b.tagline !== undefined) {
    if (typeof b.tagline !== "string" || b.tagline.length > 120) throw new HttpError(400, "Keep the tagline under 120 characters.");
    out.tagline = b.tagline.trim();
  }
  return out;
}

function slugFor(db: DB, name: string): string {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "club";
  const taken = (s: string) => !!db.prepare("SELECT 1 FROM clubs WHERE slug = ?").get(s) || ["new", "join", "mine"].includes(s);
  if (!taken(base)) return base;
  for (let i = 2; i < 100; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`;
  return `${base}-${randomBytes(3).toString("hex")}`;
}

// ---- Lookups ----

type ClubRow = { id: string; slug: string; name: string; color: string; tagline: string };
const brand = (r: ClubRow): ClubBrand => ({ slug: r.slug, name: r.name, color: r.color, tagline: r.tagline });

function clubBySlug(db: DB, slug: unknown): ClubRow {
  const row = typeof slug === "string" ? (db.prepare("SELECT id, slug, name, color, tagline FROM clubs WHERE slug = ?").get(slug) as ClubRow | undefined) : undefined;
  if (!row) throw new HttpError(404, "Club not found.");
  return row;
}

export function clubRoleOf(db: DB, clubId: string, userId: string | undefined): ClubRole | null {
  if (!userId) return null;
  const r = db.prepare("SELECT role FROM club_members WHERE club_id = ? AND user_id = ?").get(clubId, userId) as { role: string } | undefined;
  return r && isClubRole(r.role) ? r.role : null;
}

/** The staff role a user gets in a tournament through the club that hosts it. */
export function clubStaffRoleIn(db: DB, tournamentId: string, userId: string | undefined): StaffRole | null {
  if (!userId) return null;
  const r = stmt(db, "SELECT m.role FROM tournaments t INDEXED BY tournaments_meta JOIN club_members m ON m.club_id = t.club_id WHERE t.id = ? AND m.user_id = ?").get(tournamentId, userId) as
    | { role: string }
    | undefined;
  return r && isClubRole(r.role) ? clubStaffRole(r.role) : null;
}

/** The hosting club of every club tournament, by tournament id (one query, for listing them all). */
export function clubsByTournament(db: DB): Map<string, { clubId: string; brand: ClubBrand }> {
  const rows = stmt(
    db,
    "SELECT t.id AS tid, c.id, c.slug, c.name, c.color, c.tagline FROM tournaments t INDEXED BY tournaments_meta JOIN clubs c ON c.id = t.club_id",
  ).all() as (ClubRow & { tid: string })[];
  return new Map(rows.map((r) => [r.tid, { clubId: r.id, brand: brand(r) }]));
}

/** A user's staff role in each club they belong to, by club id. */
export function clubStaffRolesOf(db: DB, userId: string): Map<string, StaffRole> {
  const rows = stmt(db, "SELECT club_id, role FROM club_members WHERE user_id = ?").all(userId) as { club_id: string; role: string }[];
  return new Map(rows.filter((r) => isClubRole(r.role)).map((r) => [r.club_id, clubStaffRole(r.role as ClubRole)]));
}

/** Club staff for a tournament, for its staff list. */
export function clubStaffFor(db: DB, tournamentId: string): { userId: string; name: string; email: string; role: StaffRole; clubRole: ClubRole }[] {
  const rows = db
    .prepare(
      `SELECT u.id AS userId, u.name, u.email, m.role FROM tournaments t JOIN club_members m ON m.club_id = t.club_id JOIN users u ON u.id = m.user_id
       WHERE t.id = ? ORDER BY u.name`,
    )
    .all(tournamentId) as { userId: string; name: string; email: string; role: string }[];
  return rows.filter((r) => isClubRole(r.role)).map((r) => ({ userId: r.userId, name: r.name, email: r.email, role: clubStaffRole(r.role as ClubRole), clubRole: r.role as ClubRole }));
}

export function clubForTournament(db: DB, tournamentId: string): ClubBrand | null {
  const r = stmt(db, "SELECT c.id, c.slug, c.name, c.color, c.tagline FROM tournaments t INDEXED BY tournaments_meta JOIN clubs c ON c.id = t.club_id WHERE t.id = ?").get(tournamentId) as
    | ClubRow
    | undefined;
  return r ? brand(r) : null;
}

export function myClubs(db: DB, userId: string | undefined): MyClub[] {
  if (!userId) return [];
  const rows = db
    .prepare("SELECT c.id, c.slug, c.name, c.color, c.tagline, m.role FROM club_members m JOIN clubs c ON c.id = m.club_id WHERE m.user_id = ? ORDER BY c.name")
    .all(userId) as (ClubRow & { role: string })[];
  return rows.filter((r) => isClubRole(r.role)).map((r) => ({ ...brand(r), role: r.role as ClubRole }));
}

/** The club a new tournament goes into: the user must be one of its admins or directors. */
export function clubForNewTournament(db: DB, userId: string, slug: unknown): string {
  const club = clubBySlug(db, slug);
  const role = clubRoleOf(db, club.id, userId);
  if (role !== "admin" && role !== "director") throw new HttpError(403, `Only ${club.name}'s admins and directors can create its tournaments.`);
  return club.id;
}

export const canCreateInSomeClub = (db: DB, userId: string) =>
  !!db.prepare("SELECT 1 FROM club_members WHERE user_id = ? AND role IN ('admin', 'director') LIMIT 1").get(userId);

// ---- Clubs ----

export function createClub(db: DB, userId: string, raw: unknown, now = Date.now()): ClubBrand {
  const input = checkClubInput(raw, false) as { name: string; color: string; tagline?: string };
  const mine = (db.prepare("SELECT COUNT(*) AS n FROM clubs WHERE created_by = ?").get(userId) as { n: number }).n;
  if (mine >= MAX_CLUBS_PER_USER) throw new HttpError(429, `You can start up to ${MAX_CLUBS_PER_USER} clubs.`);
  const id = randomUUID();
  const slug = slugFor(db, input.name);
  tx(db, () => {
    db.prepare("INSERT INTO clubs (id, slug, name, color, tagline, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      id,
      slug,
      input.name,
      input.color,
      input.tagline ?? "",
      userId,
      now,
    );
    db.prepare("INSERT INTO club_members (club_id, user_id, role, added_at) VALUES (?, ?, 'admin', ?)").run(id, userId, now);
  });
  return { slug, name: input.name, color: input.color, tagline: input.tagline ?? "" };
}

export function updateClub(db: DB, slug: unknown, userId: string, raw: unknown): ClubBrand {
  const club = clubBySlug(db, slug);
  requireClubAdmin(db, club, userId);
  const input = checkClubInput(raw, true);
  const next = { ...club, ...input };
  db.prepare("UPDATE clubs SET name = ?, color = ?, tagline = ? WHERE id = ?").run(next.name, next.color, next.tagline, club.id);
  return brand(next);
}

function requireClubAdmin(db: DB, club: ClubRow, userId: string | undefined) {
  if (!userId) throw new HttpError(401, "Sign in first.");
  if (clubRoleOf(db, club.id, userId) !== "admin") throw new HttpError(403, `Only ${club.name}'s admins can do that.`);
}

/** Public club page; members also see the member list, admins the open invites. */
export function clubDetail(db: DB, slug: unknown, userId: string | undefined, now = Date.now()): ClubDetail {
  const club = clubBySlug(db, slug);
  const myRole = clubRoleOf(db, club.id, userId);
  const ids = new Set((db.prepare("SELECT id FROM tournaments WHERE club_id = ?").all(club.id) as { id: string }[]).map((r) => r.id));
  return {
    ...brand(club),
    myRole,
    tournaments: listTournaments(db, userId).filter((t) => ids.has(t.id)),
    members: myRole ? listMembers(db, club.id) : null,
    invites: myRole === "admin" ? listInvites(db, club.id, now) : null,
  };
}

function listMembers(db: DB, clubId: string): ClubMember[] {
  const order = "CASE m.role WHEN 'admin' THEN 0 WHEN 'director' THEN 1 ELSE 2 END";
  return db
    .prepare(`SELECT u.id AS userId, u.name, u.email, m.role FROM club_members m JOIN users u ON u.id = m.user_id WHERE m.club_id = ? ORDER BY ${order}, u.name`)
    .all(clubId) as unknown as ClubMember[];
}

const adminCount = (db: DB, clubId: string) => (db.prepare("SELECT COUNT(*) AS n FROM club_members WHERE club_id = ? AND role = 'admin'").get(clubId) as { n: number }).n;

export function setMemberRole(db: DB, slug: unknown, actorId: string, userId: unknown, roleRaw: unknown) {
  const club = clubBySlug(db, slug);
  requireClubAdmin(db, club, actorId);
  if (!isClubRole(roleRaw)) throw new HttpError(400, "Pick a role.");
  const current = typeof userId === "string" ? clubRoleOf(db, club.id, userId) : null;
  if (!current) throw new HttpError(404, "That person isn't in this club.");
  if (current === "admin" && roleRaw !== "admin" && adminCount(db, club.id) <= 1) throw new HttpError(400, "A club needs at least one admin.");
  db.prepare("UPDATE club_members SET role = ? WHERE club_id = ? AND user_id = ?").run(roleRaw, club.id, userId as string);
  return listMembers(db, club.id);
}

/** Admins remove anyone; any member can remove themself (leave). */
export function removeMember(db: DB, slug: unknown, actorId: string, userId: unknown) {
  const club = clubBySlug(db, slug);
  if (actorId !== userId) requireClubAdmin(db, club, actorId);
  const current = typeof userId === "string" ? clubRoleOf(db, club.id, userId) : null;
  if (!current) throw new HttpError(404, "That person isn't in this club.");
  if (current === "admin" && adminCount(db, club.id) <= 1) throw new HttpError(400, "A club needs at least one admin. Make someone else an admin first.");
  db.prepare("DELETE FROM club_members WHERE club_id = ? AND user_id = ?").run(club.id, userId as string);
  return listMembers(db, club.id);
}

// ---- Invites ----

function listInvites(db: DB, clubId: string, now: number): ClubInviteInfo[] {
  return db
    .prepare("SELECT id, email, role, expires_at AS expiresAt FROM club_invites WHERE club_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC")
    .all(clubId, now) as unknown as ClubInviteInfo[];
}

/** Creates (or renews) an invite and returns the raw link token, which is only shown once. */
export function inviteToClub(db: DB, slug: unknown, actorId: string, emailRaw: unknown, roleRaw: unknown, now = Date.now()) {
  const club = clubBySlug(db, slug);
  requireClubAdmin(db, club, actorId);
  const email = typeof emailRaw === "string" ? emailRaw.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new HttpError(400, "Enter a valid email address.");
  if (!isClubRole(roleRaw)) throw new HttpError(400, "Pick a role.");
  const existing = db.prepare("SELECT 1 FROM club_members m JOIN users u ON u.id = m.user_id WHERE m.club_id = ? AND u.email = ?").get(club.id, email);
  if (existing) throw new HttpError(409, "They're already in this club. Change their role in the member list.");
  const open = (db.prepare("SELECT COUNT(*) AS n FROM club_invites WHERE club_id = ? AND accepted_at IS NULL AND expires_at > ?").get(club.id, now) as { n: number }).n;
  if (open >= 50) throw new HttpError(429, "This club has 50 open invites. Cancel some first.");
  const token = randomBytes(32).toString("base64url");
  tx(db, () => {
    db.prepare("DELETE FROM club_invites WHERE club_id = ? AND email = ? AND accepted_at IS NULL").run(club.id, email);
    db.prepare(
      "INSERT INTO club_invites (id, club_id, email, role, token_hash, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(randomUUID(), club.id, email, roleRaw, sha256(token), actorId, now, now + INVITE_DAYS * 86_400_000);
  });
  const inviter = db.prepare("SELECT name FROM users WHERE id = ?").get(actorId) as { name: string };
  return { token, email, role: roleRaw, club: brand(club), inviter: inviter.name, invites: listInvites(db, club.id, now) };
}

export function cancelInvite(db: DB, slug: unknown, actorId: string, inviteId: unknown, now = Date.now()) {
  const club = clubBySlug(db, slug);
  requireClubAdmin(db, club, actorId);
  db.prepare("DELETE FROM club_invites WHERE id = ? AND club_id = ? AND accepted_at IS NULL").run(String(inviteId), club.id);
  return listInvites(db, club.id, now);
}

type InviteRow = { id: string; club_id: string; email: string; role: string; expires_at: number; accepted_at: number | null };

function inviteByToken(db: DB, token: unknown, now: number): InviteRow {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) throw new HttpError(404, "This invite link isn't valid.");
  const row = db.prepare("SELECT id, club_id, email, role, expires_at, accepted_at FROM club_invites WHERE token_hash = ?").get(sha256(token)) as InviteRow | undefined;
  if (!row) throw new HttpError(404, "This invite link isn't valid. It may have been cancelled or replaced by a newer one.");
  if (row.accepted_at != null) throw new HttpError(410, "This invite has already been used.");
  if (row.expires_at < now) throw new HttpError(410, "This invite has expired. Ask the club for a new one.");
  return row;
}

/** What an invite link is for, so the page can say who it's from before anyone accepts. */
export function describeInvite(db: DB, token: unknown, userEmail: string | undefined, now = Date.now()) {
  const inv = inviteByToken(db, token, now);
  const club = db.prepare("SELECT id, slug, name, color, tagline FROM clubs WHERE id = ?").get(inv.club_id) as ClubRow;
  return { club: brand(club), role: inv.role as ClubRole, email: inv.email, matches: !!userEmail && userEmail.toLowerCase() === inv.email };
}

function join(db: DB, inv: InviteRow, userId: string, now: number) {
  tx(db, () => {
    const current = clubRoleOf(db, inv.club_id, userId);
    // Joining never lowers a role someone already has.
    const rank = (r: ClubRole | null) => (r === "admin" ? 3 : r === "director" ? 2 : r === "staff" ? 1 : 0);
    if (rank(inv.role as ClubRole) > rank(current))
      db.prepare(
        "INSERT INTO club_members (club_id, user_id, role, added_at) VALUES (?, ?, ?, ?) ON CONFLICT (club_id, user_id) DO UPDATE SET role = excluded.role",
      ).run(inv.club_id, userId, inv.role, now);
    db.prepare("UPDATE club_invites SET accepted_at = ? WHERE id = ?").run(now, inv.id);
  });
  const club = db.prepare("SELECT id, slug, name, color, tagline FROM clubs WHERE id = ?").get(inv.club_id) as ClubRow;
  return brand(club);
}

/** Accepts by link. The link proves access to the mailbox, but the signed-in account must use that same email. */
export function acceptInviteByToken(db: DB, token: unknown, user: { id: string; email: string }, now = Date.now()): ClubBrand {
  const inv = inviteByToken(db, token, now);
  if (user.email.toLowerCase() !== inv.email)
    throw new HttpError(403, `This invite is for ${inv.email}. Sign in with that email to accept it.`);
  return join(db, inv, user.id, now);
}

/** Invites waiting for this account's email (shown on the Account page). */
export function pendingInvitesFor(db: DB, email: string | undefined, now = Date.now()): PendingClubInvite[] {
  if (!email) return [];
  const rows = db
    .prepare(
      `SELECT i.id, i.role, c.slug, c.name, c.color, c.tagline FROM club_invites i JOIN clubs c ON c.id = i.club_id
       WHERE i.email = ? AND i.accepted_at IS NULL AND i.expires_at > ? ORDER BY i.created_at DESC`,
    )
    .all(email.toLowerCase(), now) as (ClubRow & { role: string })[];
  return rows.map((r) => ({ id: r.id, role: r.role as ClubRole, club: brand(r) }));
}

/**
 * Accepts an invite from the Account page (no link). Anyone can type any email
 * at sign-up, so this needs a confirmed email address.
 */
export function acceptInviteById(db: DB, inviteId: unknown, user: { id: string; email: string; emailVerified?: boolean }, now = Date.now()): ClubBrand {
  const inv = db
    .prepare("SELECT id, club_id, email, role, expires_at, accepted_at FROM club_invites WHERE id = ?")
    .get(String(inviteId)) as InviteRow | undefined;
  if (!inv || inv.email !== user.email.toLowerCase() || inv.accepted_at != null || inv.expires_at < now) throw new HttpError(404, "That invite isn't available.");
  if (!user.emailVerified) throw new HttpError(403, "Confirm your email address first, or use the link in the invite email.");
  return join(db, inv, user.id, now);
}

export function declineInvite(db: DB, inviteId: unknown, email: string) {
  db.prepare("DELETE FROM club_invites WHERE id = ? AND email = ? AND accepted_at IS NULL").run(String(inviteId), email.toLowerCase());
}
