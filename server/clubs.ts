import { validEmail } from "../src/shared/email";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ClubBrand, ClubDetail, ClubInviteInfo, ClubMember, ClubRole, MyClub, PendingClubInvite } from "../src/shared/api";
import { ASSIGNABLE_CLUB_ROLES, CLUB_ROLES } from "../src/shared/clubs";
import { STAFF_ROLES, type StaffRole } from "../src/shared/permissions";
import { stmt, tx, type DB } from "./db";
import { HttpError, listTournaments, siteRoleOf } from "./tournaments";

// Clubs (organizations). The site owner approves people to run one (see
// applications.ts), which makes them its Tournament Director. The club's
// Tournament Directors then give its members any mix of the other roles:
//   director     - gives roles, creates tournaments and leagues; Tournament Director on every club tournament
//   admin        - the club's name, branding and payouts; nothing on tournaments
//   co_director, checkin_desk, scorekeeper - that staff role on every club tournament
//   player       - a member with no staff tools
// Only the site owner gives or takes away "director". Club roles only reach
// tournaments whose club_id is that club, so one club's staff never get powers
// over another club's events or see its members.

const INVITE_DAYS = 14;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const isClubRole = (v: unknown): v is ClubRole => typeof v === "string" && (CLUB_ROLES as readonly string[]).includes(v);

/** Stored roles ("director,admin") to a list, in the usual order. */
export const parseRoles = (s: string): ClubRole[] => {
  const held = new Set(s.split(","));
  return CLUB_ROLES.filter((r) => held.has(r));
};

/** SQL: whether a "roles" column includes this role. */
const has = (role: ClubRole, col = "roles") => `instr(',' || ${col} || ',', ',${role},') > 0`;

/** The closest old single role, for an earlier version of the app reading this database. Never more than they have now. */
const legacyRole = (roles: ClubRole[]) =>
  roles.includes("director") ? (roles.includes("admin") ? "admin" : "director") : roles.includes("co_director") ? "staff" : "member";

/** The tournament staff roles these club roles give on the club's tournaments. */
export const clubStaffRoles = (roles: readonly ClubRole[]): StaffRole[] => STAFF_ROLES.filter((r) => roles.includes(r));

/** A mix of roles from a form: known ones only, at least one, each once. */
function checkRoles(v: unknown): ClubRole[] {
  if (!Array.isArray(v) || v.length > 20 || !v.every(isClubRole)) throw new HttpError(400, "Pick their roles.");
  const roles = CLUB_ROLES.filter((r) => v.includes(r));
  if (!roles.length) throw new HttpError(400, "Pick at least one role.");
  return roles;
}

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

/** Someone's roles in a club (empty = not a member). */
export function clubRolesOf(db: DB, clubId: string, userId: string | undefined): ClubRole[] {
  if (!userId) return [];
  const r = db.prepare("SELECT roles FROM club_members WHERE club_id = ? AND user_id = ?").get(clubId, userId) as { roles: string } | undefined;
  return r ? parseRoles(r.roles) : [];
}

/** The staff roles a user gets in a tournament through the club that hosts it. */
export function clubStaffRolesIn(db: DB, tournamentId: string, userId: string | undefined): StaffRole[] {
  if (!userId) return [];
  const r = stmt(db, "SELECT m.roles FROM tournaments t INDEXED BY tournaments_meta JOIN club_members m ON m.club_id = t.club_id WHERE t.id = ? AND m.user_id = ?").get(tournamentId, userId) as
    | { roles: string }
    | undefined;
  return r ? clubStaffRoles(parseRoles(r.roles)) : [];
}

/** The hosting club of every club tournament, by tournament id (one query, for listing them all). */
export function clubsByTournament(db: DB): Map<string, { clubId: string; brand: ClubBrand }> {
  const rows = stmt(
    db,
    "SELECT t.id AS tid, c.id, c.slug, c.name, c.color, c.tagline FROM tournaments t INDEXED BY tournaments_meta JOIN clubs c ON c.id = t.club_id",
  ).all() as (ClubRow & { tid: string })[];
  return new Map(rows.map((r) => [r.tid, { clubId: r.id, brand: brand(r) }]));
}

/** A user's strongest staff role in each club they help, by club id. */
export function clubStaffRolesOf(db: DB, userId: string): Map<string, StaffRole> {
  const rows = stmt(db, "SELECT club_id, roles FROM club_members WHERE user_id = ?").all(userId) as { club_id: string; roles: string }[];
  return new Map(rows.map((r) => [r.club_id, clubStaffRoles(parseRoles(r.roles))[0]] as const).filter((r): r is readonly [string, StaffRole] => !!r[1]));
}

/** Club members with a staff role on a tournament, for its staff list. */
export function clubStaffFor(db: DB, tournamentId: string): { userId: string; name: string; email: string; roles: StaffRole[] }[] {
  const rows = db
    .prepare(
      `SELECT u.id AS userId, u.name, u.email, m.roles FROM tournaments t JOIN club_members m ON m.club_id = t.club_id JOIN users u ON u.id = m.user_id
       WHERE t.id = ? ORDER BY u.name`,
    )
    .all(tournamentId) as { userId: string; name: string; email: string; roles: string }[];
  return rows.map((r) => ({ ...r, roles: clubStaffRoles(parseRoles(r.roles)) })).filter((r) => r.roles.length > 0);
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
    .prepare("SELECT c.id, c.slug, c.name, c.color, c.tagline, m.roles FROM club_members m JOIN clubs c ON c.id = m.club_id WHERE m.user_id = ? ORDER BY c.name")
    .all(userId) as (ClubRow & { roles: string })[];
  return rows.map((r) => ({ ...brand(r), roles: parseRoles(r.roles) }));
}

/** The club a new tournament or league goes into: the user must be one of its Tournament Directors. */
export function clubForNewTournament(db: DB, userId: string, slug: unknown): string {
  const club = clubBySlug(db, slug);
  if (!clubRolesOf(db, club.id, userId).includes("director")) throw new HttpError(403, `Only ${club.name}'s Tournament Directors can create its events.`);
  return club.id;
}

export const canCreateInSomeClub = (db: DB, userId: string) =>
  !!db.prepare(`SELECT 1 FROM club_members WHERE user_id = ? AND ${has("director")} LIMIT 1`).get(userId);

// ---- Clubs ----

/**
 * Starts a club with this person as its Tournament Director and Club Admin.
 * Only called once the site owner has said yes: by approving an application, or
 * by starting the club themself.
 */
export const createClub = (db: DB, userId: string, raw: unknown, now = Date.now()): ClubBrand => tx(db, () => insertClub(db, userId, raw, now));

/** createClub for a caller that already has a transaction open. */
export function insertClub(db: DB, userId: string, raw: unknown, now = Date.now()): ClubBrand {
  const input = checkClubInput(raw, false) as { name: string; color: string; tagline?: string };
  const id = randomUUID();
  const slug = slugFor(db, input.name);
  db.prepare("INSERT INTO clubs (id, slug, name, color, tagline, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, slug, input.name, input.color, input.tagline ?? "", userId, now);
  addClubRoles(db, id, userId, ["director", "admin"], now);
  return { slug, name: input.name, color: input.color, tagline: input.tagline ?? "" };
}

/** Adds roles to a member (or adds the member), keeping any they already have. No permission check: callers decide. */
export function addClubRoles(db: DB, clubId: string, userId: string, roles: ClubRole[], now = Date.now()) {
  saveRoles(db, clubId, userId, CLUB_ROLES.filter((r) => roles.includes(r) || clubRolesOf(db, clubId, userId).includes(r)), now);
}

function saveRoles(db: DB, clubId: string, userId: string, roles: ClubRole[], now = Date.now()) {
  db.prepare(
    `INSERT INTO club_members (club_id, user_id, role, roles, added_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (club_id, user_id) DO UPDATE SET role = excluded.role, roles = excluded.roles`,
  ).run(clubId, userId, legacyRole(roles), roles.join(","), now);
}

export function updateClub(db: DB, slug: unknown, userId: string, raw: unknown): ClubBrand {
  const club = clubBySlug(db, slug);
  requireClubAdmin(db, club, userId);
  const input = checkClubInput(raw, true);
  const next = { ...club, ...input };
  db.prepare("UPDATE clubs SET name = ?, color = ?, tagline = ? WHERE id = ?").run(next.name, next.color, next.tagline, club.id);
  return brand(next);
}

/** Branding: the club's admins and Tournament Directors, and the site owner. */
function requireClubAdmin(db: DB, club: ClubRow, userId: string) {
  const roles = clubRolesOf(db, club.id, userId);
  if (!roles.includes("admin") && !roles.includes("director") && siteRoleOf(db, userId) !== "owner")
    throw new HttpError(403, `Only ${club.name}'s admins and Tournament Directors can do that.`);
}

/** Which roles this person may give and take away in this club: none unless they direct it or own the site. */
function assignableBy(db: DB, clubId: string, userId: string | undefined): ClubRole[] {
  if (!userId) return [];
  if (siteRoleOf(db, userId) === "owner") return [...CLUB_ROLES];
  return clubRolesOf(db, clubId, userId).includes("director") ? ASSIGNABLE_CLUB_ROLES : [];
}

function requireAssigner(db: DB, club: ClubRow, userId: string): ClubRole[] {
  const roles = assignableBy(db, club.id, userId);
  if (!roles.length) throw new HttpError(403, `Only ${club.name}'s Tournament Directors can do that.`);
  return roles;
}

/** Public club page. The people who run it also see its members; those who give roles see open invites. */
export function clubDetail(db: DB, slug: unknown, userId: string | undefined, now = Date.now()): ClubDetail {
  const club = clubBySlug(db, slug);
  const myRoles = clubRolesOf(db, club.id, userId);
  const assignable = assignableBy(db, club.id, userId);
  // Desk helpers, scorekeepers and players don't need everyone's email address.
  const seesAll = assignable.length > 0 || myRoles.includes("admin") || myRoles.includes("co_director");
  const ids = new Set((db.prepare("SELECT id FROM tournaments WHERE club_id = ?").all(club.id) as { id: string }[]).map((r) => r.id));
  return {
    ...brand(club),
    myRoles,
    assignable,
    tournaments: listTournaments(db, userId).filter((t) => ids.has(t.id)),
    members: seesAll ? listMembers(db, club.id) : myRoles.length ? listMembers(db, club.id).filter((m) => m.userId === userId) : null,
    invites: assignable.length ? listInvites(db, club.id, now) : null,
  };
}

function listMembers(db: DB, clubId: string): ClubMember[] {
  const rows = db
    .prepare("SELECT u.id AS userId, u.name, u.email, m.roles FROM club_members m JOIN users u ON u.id = m.user_id WHERE m.club_id = ? ORDER BY u.name")
    .all(clubId) as { userId: string; name: string; email: string; roles: string }[];
  const rank = (m: ClubMember) => (m.roles.length ? CLUB_ROLES.indexOf(m.roles[0]) : CLUB_ROLES.length);
  return rows.map((r) => ({ ...r, roles: parseRoles(r.roles) })).sort((a, b) => rank(a) - rank(b)); // names stay in order within a rank
}

/** The club's Tournament Directors' names. */
export const clubDirectors = (db: DB, clubId: string): string[] =>
  listMembers(db, clubId)
    .filter((m) => m.roles.includes("director"))
    .map((m) => m.name);

const directorCount = (db: DB, clubId: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM club_members WHERE club_id = ? AND ${has("director")}`).get(clubId) as { n: number }).n;

/** Sets a member's roles. Tournament Directors can give any mix but Tournament Director, which is the site owner's to give and take. */
export function setMemberRoles(db: DB, slug: unknown, actorId: string, userId: unknown, rolesRaw: unknown) {
  const club = clubBySlug(db, slug);
  const allowed = requireAssigner(db, club, actorId);
  const roles = checkRoles(rolesRaw);
  const current = typeof userId === "string" ? clubRolesOf(db, club.id, userId) : [];
  if (!current.length) throw new HttpError(404, "That person isn't in this club. Invite them first.");
  if (current.includes("director") !== roles.includes("director")) {
    if (!allowed.includes("director")) throw new HttpError(403, "Only the site owner can add or remove Tournament Directors. Ask them to apply.");
    if (current.includes("director") && directorCount(db, club.id) <= 1) throw new HttpError(400, "A club needs at least one Tournament Director.");
  }
  saveRoles(db, club.id, userId as string, roles);
  return listMembers(db, club.id);
}

/** Tournament Directors remove anyone but each other; any member can leave. */
export function removeMember(db: DB, slug: unknown, actorId: string, userId: unknown) {
  const club = clubBySlug(db, slug);
  const allowed = actorId === userId ? null : requireAssigner(db, club, actorId);
  const current = typeof userId === "string" ? clubRolesOf(db, club.id, userId) : [];
  if (!current.length) throw new HttpError(404, "That person isn't in this club.");
  if (current.includes("director")) {
    if (allowed && !allowed.includes("director")) throw new HttpError(403, "Only the site owner can remove a Tournament Director.");
    if (directorCount(db, club.id) <= 1) throw new HttpError(400, "A club needs at least one Tournament Director. Ask the site owner to add another first.");
  }
  db.prepare("DELETE FROM club_members WHERE club_id = ? AND user_id = ?").run(club.id, userId as string);
  return allowed ? listMembers(db, club.id) : []; // someone who just left doesn't get the list
}

// ---- Invites ----

function listInvites(db: DB, clubId: string, now: number): ClubInviteInfo[] {
  const rows = db
    .prepare("SELECT id, email, roles, expires_at AS expiresAt FROM club_invites WHERE club_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC")
    .all(clubId, now) as { id: string; email: string; roles: string; expiresAt: number }[];
  return rows.map((r) => ({ ...r, roles: parseRoles(r.roles) }));
}

/** Creates (or renews) an invite and returns the raw link token, which is only shown once. */
export function inviteToClub(db: DB, slug: unknown, actorId: string, emailRaw: unknown, rolesRaw: unknown, now = Date.now()) {
  const club = clubBySlug(db, slug);
  const allowed = requireAssigner(db, club, actorId);
  const email = typeof emailRaw === "string" ? emailRaw.trim().toLowerCase() : "";
  if (!validEmail(email)) throw new HttpError(400, "Enter a valid email address.");
  const roles = checkRoles(rolesRaw);
  if (!roles.every((r) => allowed.includes(r))) throw new HttpError(403, "Only the site owner can add Tournament Directors. Ask them to apply.");
  const existing = db.prepare("SELECT 1 FROM club_members m JOIN users u ON u.id = m.user_id WHERE m.club_id = ? AND u.email = ?").get(club.id, email);
  if (existing) throw new HttpError(409, "They're already in this club. Change their roles in the member list.");
  const open = (db.prepare("SELECT COUNT(*) AS n FROM club_invites WHERE club_id = ? AND accepted_at IS NULL AND expires_at > ?").get(club.id, now) as { n: number }).n;
  if (open >= 50) throw new HttpError(429, "This club has 50 open invites. Cancel some first.");
  const token = randomBytes(32).toString("base64url");
  tx(db, () => {
    db.prepare("DELETE FROM club_invites WHERE club_id = ? AND email = ? AND accepted_at IS NULL").run(club.id, email);
    db.prepare(
      "INSERT INTO club_invites (id, club_id, email, role, roles, token_hash, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(randomUUID(), club.id, email, legacyRole(roles), roles.join(","), sha256(token), actorId, now, now + INVITE_DAYS * 86_400_000);
  });
  const inviter = db.prepare("SELECT name FROM users WHERE id = ?").get(actorId) as { name: string };
  return { token, email, roles, club: brand(club), inviter: inviter.name, invites: listInvites(db, club.id, now) };
}

export function cancelInvite(db: DB, slug: unknown, actorId: string, inviteId: unknown, now = Date.now()) {
  const club = clubBySlug(db, slug);
  requireAssigner(db, club, actorId);
  db.prepare("DELETE FROM club_invites WHERE id = ? AND club_id = ? AND accepted_at IS NULL").run(String(inviteId), club.id);
  return listInvites(db, club.id, now);
}

type InviteRow = { id: string; club_id: string; email: string; roles: string; expires_at: number; accepted_at: number | null };

function inviteByToken(db: DB, token: unknown, now: number): InviteRow {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) throw new HttpError(404, "This invite link isn't valid.");
  const row = db.prepare("SELECT id, club_id, email, roles, expires_at, accepted_at FROM club_invites WHERE token_hash = ?").get(sha256(token)) as InviteRow | undefined;
  if (!row) throw new HttpError(404, "This invite link isn't valid. It may have been cancelled or replaced by a newer one.");
  if (row.accepted_at != null) throw new HttpError(410, "This invite has already been used.");
  if (row.expires_at < now) throw new HttpError(410, "This invite has expired. Ask the club for a new one.");
  return row;
}

/** What an invite link is for, so the page can say who it's from before anyone accepts. */
export function describeInvite(db: DB, token: unknown, userEmail: string | undefined, now = Date.now()) {
  const inv = inviteByToken(db, token, now);
  const club = db.prepare("SELECT id, slug, name, color, tagline FROM clubs WHERE id = ?").get(inv.club_id) as ClubRow;
  return { club: brand(club), roles: parseRoles(inv.roles), email: inv.email, matches: !!userEmail && userEmail.toLowerCase() === inv.email };
}

function join(db: DB, inv: InviteRow, userId: string, now: number) {
  tx(db, () => {
    addClubRoles(db, inv.club_id, userId, parseRoles(inv.roles), now); // never takes away a role someone already has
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

/** Invites waiting for this account's email (shown on the Account page). Only once it's confirmed: anyone can type any email at sign-up. */
export function pendingInvitesFor(db: DB, user: { email: string; emailVerified?: boolean }, now = Date.now()): PendingClubInvite[] {
  if (!user.emailVerified) return [];
  const rows = db
    .prepare(
      `SELECT i.id, i.roles, c.slug, c.name, c.color, c.tagline FROM club_invites i JOIN clubs c ON c.id = i.club_id
       WHERE i.email = ? AND i.accepted_at IS NULL AND i.expires_at > ? ORDER BY i.created_at DESC`,
    )
    .all(user.email.toLowerCase(), now) as (ClubRow & { roles: string })[];
  return rows.map((r) => ({ id: r.id, roles: parseRoles(r.roles), club: brand(r) }));
}

/**
 * Accepts an invite from the Account page (no link). Anyone can type any email
 * at sign-up, so this needs a confirmed email address.
 */
export function acceptInviteById(db: DB, inviteId: unknown, user: { id: string; email: string; emailVerified?: boolean }, now = Date.now()): ClubBrand {
  const inv = db
    .prepare("SELECT id, club_id, email, roles, expires_at, accepted_at FROM club_invites WHERE id = ?")
    .get(String(inviteId)) as InviteRow | undefined;
  if (!inv || inv.email !== user.email.toLowerCase() || inv.accepted_at != null || inv.expires_at < now) throw new HttpError(404, "That invite isn't available.");
  if (!user.emailVerified) throw new HttpError(403, "Confirm your email address first, or use the link in the invite email.");
  return join(db, inv, user.id, now);
}

export function declineInvite(db: DB, inviteId: unknown, user: { email: string; emailVerified?: boolean }) {
  if (!user.emailVerified) throw new HttpError(403, "Confirm your email address first.");
  db.prepare("DELETE FROM club_invites WHERE id = ? AND email = ? AND accepted_at IS NULL").run(String(inviteId), user.email.toLowerCase());
}
