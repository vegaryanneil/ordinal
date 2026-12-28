import { gmailBox, validEmail } from "../src/shared/email";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { PublicUser } from "../src/shared/api";
import type { DB } from "./db";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const SESSION_COOKIE = "cs_session";
export const GUEST_COOKIE = "cs_guest";
export const GUEST_DAYS = 30;
const SESSION_DAYS = 30;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scryptAsync(password, Buffer.from(saltB64, "base64"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export function validateSignup(email: string, name: string, password: string): string | null {
  if (!validEmail(email)) return "Enter a full email address, like name@example.com.";
  if (!name.trim() || name.length > 80) return "Enter your name (up to 80 characters).";
  return passwordProblem(password, email, name);
}

/**
 * Passwords people pick most often, as seen in breach lists. Anything that is
 * one of these, or one of these with digits or symbols added, is refused.
 */
const COMMON_PASSWORDS = new Set(
  (
    "password passw0rd p@ssword p@ssw0rd password1 qwerty qwertyuiop qwerty123 asdfghjkl asdfasdf zxcvbnm " +
    "letmein welcome welcome1 iloveyou admin administrator login abc123 abcd1234 abcdefg abcdefgh " +
    "monkey dragon master shadow sunshine princess football baseball basketball soccer hockey superman " +
    "batman trustno1 whatever freedom starwars pokemon jordan23 michael jennifer charlie hunter " +
    "computer internet secret changeme default letmein1 mustang harley ranger buster tigger " +
    "pickleball pickle pickles dinkdink ordinal ordinalpickleball tennis paddle courtside"
  ).split(" "),
);

/**
 * Why a password isn't good enough, or null if it's fine. Refuses short ones,
 * common ones (even with numbers or symbols added), simple runs like 12345678
 * or aaaaaaaa, and ones built from the person's own name or email.
 */
export function passwordProblem(password: string, email = "", name = ""): string | null {
  if (typeof password !== "string" || password.length < 8) return "Passwords need at least 8 characters.";
  if (password.length > 200) return "Passwords can be up to 200 characters.";
  const lower = password.toLowerCase();
  const letters = lower.replace(/[^a-z]/g, "");
  const core = lower.replace(/^[^a-z]+|[^a-z]+$/g, ""); // "Password123!" -> "password"
  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(core) || (letters.length >= 4 && COMMON_PASSWORDS.has(letters) && letters.length >= lower.length / 2))
    return "That password is too common and easy to guess. Try a few unrelated words together.";
  if (/^(.)\1+$/.test(lower) || /^(.{1,3})\1+$/.test(lower) || isRun(lower))
    return "That password is too easy to guess. Avoid repeats and runs like 12345678 or abcdefgh.";
  const local = normalizeEmail(email).split("@")[0]?.replace(/[^a-z0-9]/g, "") ?? "";
  const parts = [local, ...name.toLowerCase().split(/[^a-z]+/)].filter((w) => w.length >= 4); // 3-letter names ("Ann") would block ordinary words like "planner"
  const squashed = lower.replace(/[^a-z0-9]/g, "");
  if (parts.some((w) => squashed.includes(w)))
    return "Don't use your name or email in your password. Try a few unrelated words together.";
  return null;
}

/** "12345678", "87654321", "abcdefgh": each character one step from the last. */
function isRun(s: string) {
  if (s.length < 4) return false;
  const step = s.charCodeAt(1) - s.charCodeAt(0);
  if (Math.abs(step) !== 1) return false;
  for (let i = 2; i < s.length; i++) if (s.charCodeAt(i) - s.charCodeAt(i - 1) !== step) return false;
  return true;
}

export async function createUser(db: DB, email: string, name: string, password: string): Promise<PublicUser> {
  const id = randomUUID();
  const e = normalizeEmail(email);
  const hash = await hashPassword(password);
  db.prepare("INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(id, e, name.trim(), hash, Date.now());
  return { id, email: e, name: name.trim(), emailVerified: false };
}

/** The account with this email. For Gmail, also one that differs only by dots: it's the same inbox. */
export function findUserByEmail(db: DB, email: string) {
  type Row = { id: string; email: string; name: string; password_hash: string };
  const e = normalizeEmail(email);
  const exact = db.prepare("SELECT id, email, name, password_hash FROM users WHERE email = ?").get(e) as Row | undefined;
  const box = gmailBox(e);
  if (exact || !box) return exact;
  return db
    .prepare(
      `SELECT id, email, name, password_hash FROM users
       WHERE substr(email, instr(email, '@')) IN ('@gmail.com', '@googlemail.com') AND replace(substr(email, 1, instr(email, '@') - 1), '.', '') = ?
       ORDER BY created_at LIMIT 1`,
    )
    .get(box) as Row | undefined;
}

/** Creates a session and returns the raw token (only its hash is stored). */
export function createSession(db: DB, userId: string): { token: string; maxAgeMs: number } {
  const token = randomBytes(32).toString("base64url");
  const maxAgeMs = SESSION_DAYS * 24 * 60 * 60 * 1000;
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(sha256(token), userId, Date.now() + maxAgeMs);
  return { token, maxAgeMs };
}

export function userForToken(db: DB, token: string | undefined): PublicUser | null {
  if (!token) return null;
  const row = db
    .prepare("SELECT u.id, u.email, u.name, u.email_verified_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?")
    .get(sha256(token)) as { id: string; email: string; name: string; email_verified_at: number | null; expires_at: number } | undefined;
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
    return null;
  }
  return { id: row.id, email: row.email, name: row.name, emailVerified: row.email_verified_at != null };
}

export function deleteSession(db: DB, token: string | undefined) {
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}

// ---- Email links (verify address, reset password) ----

export type EmailPurpose = "verify" | "reset";
export const VERIFY_TTL_MS = 3 * 24 * 60 * 60 * 1000;
export const RESET_TTL_MS = 60 * 60 * 1000;

/** Creates a one-time link token (only its hash is stored). Older unused tokens for the same purpose stop working. */
export function createEmailToken(db: DB, userId: string, purpose: EmailPurpose, email: string, now = Date.now()): string {
  const token = randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM email_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL").run(userId, purpose);
  db.prepare("DELETE FROM email_tokens WHERE expires_at < ?").run(now - 7 * 24 * 60 * 60 * 1000);
  db.prepare("INSERT INTO email_tokens (token_hash, user_id, purpose, email, expires_at) VALUES (?, ?, ?, ?, ?)").run(
    sha256(token),
    userId,
    purpose,
    email,
    now + (purpose === "reset" ? RESET_TTL_MS : VERIFY_TTL_MS),
  );
  return token;
}

/** Who a still-good link belongs to, without using it up (so a refused password doesn't burn the link). Null if it's unknown, expired, used, or was sent to an email address the account no longer has. */
export function emailTokenOwner(db: DB, token: unknown, purpose: EmailPurpose, now = Date.now()): { userId: string; email: string; name: string } | null {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const row = db
    .prepare("SELECT t.user_id, t.email, t.expires_at, t.used_at, u.email AS current, u.name FROM email_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.purpose = ?")
    .get(sha256(token), purpose) as { user_id: string; email: string; expires_at: number; used_at: number | null; current: string; name: string } | undefined;
  if (!row || row.used_at != null || row.expires_at < now || row.email !== row.current) return null;
  return { userId: row.user_id, email: row.email, name: row.name };
}

/** Checks a link token and, if it's good, marks it used. Returns the user it belongs to, or null. */
export function consumeEmailToken(db: DB, token: unknown, purpose: EmailPurpose, now = Date.now()): { userId: string; email: string } | null {
  const owner = emailTokenOwner(db, token, purpose, now);
  if (!owner) return null;
  const r = db.prepare("UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL").run(now, sha256(token as string));
  if (r.changes !== 1) return null; // used by a concurrent request
  return { userId: owner.userId, email: owner.email };
}

export function markEmailVerified(db: DB, userId: string, now = Date.now()) {
  db.prepare("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?").run(now, userId);
}

export function isEmailVerified(db: DB, userId: string): boolean {
  const r = db.prepare("SELECT email_verified_at FROM users WHERE id = ?").get(userId) as { email_verified_at: number | null } | undefined;
  return r?.email_verified_at != null;
}

/** Sets a new password and signs the account out everywhere. */
export async function setPassword(db: DB, userId: string, password: string) {
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(password), userId);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* ignore malformed cookie */
    }
  }
  return out;
}

/** Simple in-memory limiter: at most `max` hits per key in a sliding window. */
export class AttemptLimiter {
  private hits = new Map<string, number[]>();
  private lastSweep = 0;
  constructor(
    private max = 10,
    private windowMs = 15 * 60_000,
  ) {}
  /** Keys being tracked (for tests). */
  get size() {
    return this.hits.size;
  }
  /** Drops keys with no hits left in the window, so memory doesn't grow with every IP or email ever seen. */
  private sweep(now: number) {
    const due = now - this.lastSweep >= this.windowMs || (this.hits.size >= 10_000 && now - this.lastSweep >= 1000);
    if (!due) return;
    this.lastSweep = now;
    for (const [k, times] of this.hits) if (!times.some((t) => now - t < this.windowMs)) this.hits.delete(k);
  }
  allow(key: string, now = Date.now()): boolean {
    this.sweep(now);
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

/** Starts a guest session (read-only access without an account). Returns the cookie value. */
export function createGuestSession(db: DB, now = Date.now()): string {
  db.prepare("DELETE FROM guest_sessions WHERE expires_at < ?").run(now);
  const token = randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO guest_sessions (token_hash, expires_at) VALUES (?, ?)").run(sha256(token), now + GUEST_DAYS * 86_400_000);
  return token;
}

export function isGuestToken(db: DB, token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;
  const row = db.prepare("SELECT expires_at FROM guest_sessions WHERE token_hash = ?").get(sha256(token)) as { expires_at: number } | undefined;
  return !!row && row.expires_at >= now;
}

export function endGuestSession(db: DB, token: string | undefined) {
  if (token) db.prepare("DELETE FROM guest_sessions WHERE token_hash = ?").run(sha256(token));
}
