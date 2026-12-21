import { createHash, randomInt } from "node:crypto";
import { followAlerts } from "../src/engine/alerts";
import { Resolver } from "../src/engine/resolve";
import { estimateWaits } from "../src/engine/scheduler";
import type { Id, TournamentState } from "../src/engine/types";
import type { NotifySettings } from "../src/shared/api";
import { playerMatches } from "../src/ui/helpers";
import type { DB } from "./db";
import { emails, type Mailer } from "./mail";
import { formatPhone, normalizePhone, SmsError, type SmsSender } from "./sms";
import { HttpError } from "./tournaments";

// Email and text alerts to players about their own matches:
//   - "You're up on Court 3 · Mixed Doubles #12" when a match is called
//   - "You won 11–7 vs … · Next: #15 vs …, about 20 min" when a match is final
// Players opt in on their Account page. Email needs a confirmed address; texts
// need a phone number confirmed with a texted code and explicit consent.

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const CODE_TTL = 10 * 60_000;
const MAX_CODE_ATTEMPTS = 5;
/** At most this many alerts per player from one change (e.g. a reset or bulk scoring). */
const MAX_PER_CHANGE = 3;

interface UserRow {
  id: string;
  email: string;
  name: string;
  email_verified_at: number | null;
  phone: string | null;
  phone_verified_at: number | null;
  notify_email: number;
  notify_sms: number;
}

// ---- Settings ----

export function notifySettings(db: DB, userId: string, mail: Mailer | null, sms: SmsSender | null): NotifySettings {
  const u = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as unknown as UserRow;
  const pending = db.prepare("SELECT phone, expires_at FROM phone_codes WHERE user_id = ?").get(userId) as { phone: string; expires_at: number } | undefined;
  return {
    email: { available: !!mail, on: !!u.notify_email, address: u.email, verified: !!u.email_verified_at },
    sms: {
      available: !!sms,
      on: !!u.notify_sms && !!u.phone && u.phone_verified_at != null,
      phone: u.phone ? formatPhone(u.phone) : null,
      phoneConfirmed: !!u.phone && u.phone_verified_at != null,
      wantsTexts: !!u.notify_sms,
      pendingPhone: pending && pending.expires_at > Date.now() ? formatPhone(pending.phone) : null,
    },
  };
}

export function updateNotifySettings(db: DB, userId: string, raw: unknown) {
  const i = (raw ?? {}) as { email?: unknown; sms?: unknown };
  const u = db.prepare("SELECT email_verified_at, phone, phone_verified_at FROM users WHERE id = ?").get(userId) as {
    email_verified_at: number | null;
    phone: string | null;
    phone_verified_at: number | null;
  };
  if (i.email !== undefined) {
    if (i.email && !u.email_verified_at) throw new HttpError(400, "Confirm your email address first (check your inbox for the link).");
    db.prepare("UPDATE users SET notify_email = ? WHERE id = ?").run(i.email ? 1 : 0, userId);
  }
  if (i.sms !== undefined) {
    if (i.sms && (!u.phone || u.phone_verified_at == null)) throw new HttpError(400, "Add and confirm your mobile number first.");
    db.prepare("UPDATE users SET notify_sms = ?, sms_consent_at = CASE WHEN ? THEN COALESCE(sms_consent_at, ?) ELSE sms_consent_at END WHERE id = ?").run(
      i.sms ? 1 : 0,
      i.sms ? 1 : 0,
      Date.now(),
      userId,
    );
  }
}

/**
 * A mobile number from the sign-up form. It's saved but not confirmed: nothing
 * is texted to it until the player enters a texted code. If they ticked the box
 * for texts (and texts are set up), the code goes out now.
 */
export async function saveSignupPhone(db: DB, sms: SmsSender | null, userId: string, raw: unknown, wantsTexts: boolean, now = Date.now()) {
  const phone = normalizePhone(raw);
  if (!phone) return;
  db.prepare("UPDATE users SET phone = ?, phone_verified_at = NULL, notify_sms = ?, sms_consent_at = ? WHERE id = ?").run(phone, wantsTexts ? 1 : 0, wantsTexts ? now : null, userId);
  if (wantsTexts && sms) await startPhoneVerification(db, sms, userId, phone, true, now).catch(() => undefined); // they can resend it from their Account page
}

/** Checks a sign-up form's mobile number before the account is made. Returns an error, or null. */
export function signupPhoneProblem(raw: unknown, wantsTexts: unknown): string | null {
  const blank = raw == null || (typeof raw === "string" && !raw.trim());
  if (blank) return wantsTexts === true ? "Add your mobile number to get texts." : null;
  const phone = normalizePhone(raw);
  if (!phone) return "Enter a mobile number, e.g. (555) 123-4567, or +44 7700 900123 outside the US and Canada.";
  return null;
}

/** Texts a 6-digit code to confirm a new mobile number. */
export async function startPhoneVerification(db: DB, sms: SmsSender | null, userId: string, raw: unknown, consent: unknown, now = Date.now()) {
  if (!sms) throw new HttpError(400, "Text messages aren't set up on this site.");
  if (consent !== true) throw new HttpError(400, "Tick the box to agree to match texts first.");
  const phone = normalizePhone(raw);
  if (!phone) throw new HttpError(400, "Enter a mobile number, e.g. (555) 123-4567, or +44 7700 900123 outside the US and Canada.");
  // No "that number is taken" error: it would tell anyone which numbers have Ordinal accounts.
  // Whoever can read the texted code owns the number, and confirming it moves it to their account.
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  db.prepare("INSERT OR REPLACE INTO phone_codes (user_id, phone, code_hash, expires_at, attempts) VALUES (?, ?, ?, ?, 0)").run(userId, phone, sha256(`${userId}:${code}`), now + CODE_TTL);
  try {
    await sms.send({ to: phone, body: `Ordinal: your code is ${code}. It expires in 10 minutes. Reply STOP to opt out.` });
  } catch (e) {
    db.prepare("DELETE FROM phone_codes WHERE user_id = ?").run(userId);
    console.error("verification text failed:", e instanceof Error ? e.message : e);
    throw new HttpError(502, "Couldn't text that number. Check it's a mobile number that can receive texts.");
  }
  return formatPhone(phone);
}

/** Confirms the texted code; the number is saved and text alerts turn on (the player agreed when asking for the code). */
export function confirmPhone(db: DB, userId: string, raw: unknown, now = Date.now()) {
  const row = db.prepare("SELECT * FROM phone_codes WHERE user_id = ?").get(userId) as
    | { phone: string; code_hash: string; expires_at: number; attempts: number }
    | undefined;
  if (!row || row.expires_at < now) throw new HttpError(400, "That code has expired. Send a new one.");
  if (row.attempts >= MAX_CODE_ATTEMPTS) throw new HttpError(429, "Too many wrong codes. Send a new one.");
  const code = typeof raw === "string" ? raw.replace(/\D/g, "") : "";
  if (sha256(`${userId}:${code}`) !== row.code_hash) {
    db.prepare("UPDATE phone_codes SET attempts = attempts + 1 WHERE user_id = ?").run(userId);
    throw new HttpError(400, "That code isn't right. Check the text and try again.");
  }
  db.prepare("DELETE FROM phone_codes WHERE user_id = ?").run(userId);
  // The number now belongs to this account (e.g. a recycled number, or a typo on someone else's sign-up).
  db.prepare("UPDATE users SET phone = NULL, phone_verified_at = NULL, notify_sms = 0 WHERE phone = ? AND id <> ?").run(row.phone, userId);
  db.prepare("UPDATE users SET phone = ?, phone_verified_at = ?, notify_sms = 1, sms_consent_at = ? WHERE id = ?").run(row.phone, now, now, userId);
}

export function removePhone(db: DB, userId: string) {
  db.prepare("DELETE FROM phone_codes WHERE user_id = ?").run(userId);
  db.prepare("UPDATE users SET phone = NULL, phone_verified_at = NULL, notify_sms = 0 WHERE id = ?").run(userId);
}

// ---- What to say ----

export interface MatchNotice {
  /** One line, used as the email subject and the text. */
  text: string;
  /** Extra lines for the email (and the text, joined). */
  details: string[];
  /** Page on the site, e.g. /t/winter-smash/events/md40?match=9 */
  path: string;
  /** Dedupe key per player. */
  tag: string;
}

/** What a player should hear about after a change: called to a court, or a final result plus what's next. */
export function noticesFor(before: TournamentState, after: TournamentState, tid: string, playerId: Id, now: number): MatchNotice[] {
  const alerts = followAlerts(before, after, { players: [], events: [], me: playerId }).filter((a) => /^(court|final)-/.test(a.tag));
  if (!alerts.length) return [];
  const r = new Resolver(after);
  const finals: MatchNotice[] = [];
  const calls: { matchId: Id; notice: MatchNotice }[] = [];
  // When a result and the next call land in the same change, the result says
  // "Next: … on Court 2 now" and the separate "You're up" is dropped: one message, not two.
  const coveredCalls = new Set<Id>();
  for (const a of alerts) {
    const matchId = a.tag.replace(/^(court|final)-/, "");
    const path = `/t/${tid}${a.href}`;
    if (a.tag.startsWith("court-")) {
      const court = after.assignments[matchId]?.courtId ?? "";
      // Re-sent if the match is called to a different court later.
      calls.push({ matchId, notice: { text: a.text.replace(/^You are up/, "You're up"), details: ["Head to your court now."], path, tag: `court-${matchId}-${court}` } });
      continue;
    }
    const next = nextMatch(after, r, playerId, after.matches[matchId]?.eventId, now);
    if (next.calledId) coveredCalls.add(next.calledId);
    finals.push({ text: a.text, details: [next.line], path, tag: a.tag });
  }
  return [...finals, ...calls.filter((c) => !coveredCalls.has(c.matchId)).map((c) => c.notice)];
}

/** "Next: …" for after a result; calledId = the next match, if it's already on a court. */
function nextMatch(s: TournamentState, r: Resolver, playerId: Id, eventId: Id | undefined, now: number): { line: string; calledId?: Id } {
  const teamName = (id: Id | undefined) => (id && s.teams[id]?.name) || "TBD";
  const rank: Record<string, number> = { called: 0, ready: 1, waiting: 2 };
  const upcoming = playerMatches(s, r, playerId)
    .filter((v) => v.status in rank)
    .sort((a, b) => rank[a.status] - rank[b.status] || a.def.number - b.def.number);
  const next = upcoming[0];
  if (!next) {
    const ev = s.events.find((e) => e.id === eventId)?.name;
    return { line: ev ? `That was your last match in ${ev}.` : "That was your last match for now." };
  }
  const myTeam = Object.values(s.teams).find((t) => t.playerIds.includes(playerId) && (t.id === next.teamA || t.id === next.teamB));
  const opp = myTeam?.id === next.teamA ? next.teamB : next.teamA;
  const ev = s.events.find((e) => e.id === next.def.eventId)?.name ?? "";
  const label = `${ev} #${next.def.number}`;
  if (next.status === "called") {
    const court = s.courts.find((c) => c.id === s.assignments[next.def.id]?.courtId)?.name ?? "a court";
    return { line: `Next: ${label} vs ${teamName(opp)}, on ${court} now. Head there next.`, calledId: next.def.id };
  }
  if (next.status === "ready") {
    const mins = estimateWaits(s, 20, now).get(next.def.id);
    return { line: `Next: ${label} vs ${teamName(opp)}${mins !== undefined ? (mins <= 1 ? ", starting soon" : `, in about ${mins} min`) : ""}. We'll tell you when it's called.` };
  }
  return { line: `Next: ${label}, opponent still to be decided. We'll tell you when it's called.` };
}

// ---- Sending ----

export class MatchNotifier {
  constructor(
    private db: DB,
    private mail: Mailer | null,
    private sms: SmsSender | null,
    private publicUrl: string | undefined,
  ) {}

  /** Called after every tournament change. */
  async notify(tid: string, before: TournamentState, after: TournamentState, now = Date.now()) {
    if (!this.mail && !this.sms) return;
    const rows = this.db
      .prepare(
        `SELECT u.*, l.player_id FROM player_links l JOIN users u ON u.id = l.user_id
         WHERE l.tournament_id = ? AND ((u.notify_email = 1 AND u.email_verified_at IS NOT NULL) OR (u.notify_sms = 1 AND u.phone_verified_at IS NOT NULL))`,
      )
      .all(tid) as unknown as (UserRow & { player_id: string })[];
    const jobs: Promise<void>[] = [];
    for (const u of rows)
      for (const n of noticesFor(before, after, tid, u.player_id, now).slice(0, MAX_PER_CHANGE)) this.deliver(u, tid, after.name, n, now, jobs);
    await Promise.all(jobs);
    // Keep the log to the last 30 days.
    this.db.prepare("DELETE FROM notify_log WHERE at < ?").run(now - 30 * 86_400_000);
  }

  /** Sends one notice to a player's linked account (e.g. a check-in reminder), if they opted in. */
  async notifyPlayer(tid: string, tournament: string, playerId: string, n: MatchNotice, now = Date.now()) {
    if (!this.mail && !this.sms) return;
    const u = this.db
      .prepare("SELECT u.* FROM player_links l JOIN users u ON u.id = l.user_id WHERE l.tournament_id = ? AND l.player_id = ?")
      .get(tid, playerId) as unknown as UserRow | undefined;
    if (!u) return;
    const jobs: Promise<void>[] = [];
    this.deliver(u, tid, tournament, n, now, jobs);
    await Promise.all(jobs);
  }

  /** Email and/or text, each at most once per tag. */
  private deliver(u: UserRow, tid: string, tournament: string, n: MatchNotice, now: number, jobs: Promise<void>[]) {
    const log = this.db.prepare("INSERT OR IGNORE INTO notify_log (user_id, tag, channel, at) VALUES (?, ?, ?, ?)");
    const url = this.publicUrl ? `${this.publicUrl}${n.path}` : null;
    const tag = `${tid}:${n.tag}`;
    if (this.mail && u.notify_email && u.email_verified_at && log.run(u.id, tag, "email", now).changes) {
      jobs.push(this.mail.send(emails.match(u.email, u.name, { tournament, text: n.text, details: n.details, url })).catch((e) => console.error("match email failed:", e instanceof Error ? e.message : e)));
    }
    if (this.sms && u.notify_sms && u.phone && u.phone_verified_at != null && log.run(u.id, tag, "sms", now).changes) {
      const body = [`Ordinal: ${n.text}.`, ...n.details, url ?? ""].filter(Boolean).join(" ");
      jobs.push(
        this.sms.send({ to: u.phone, body }).catch((e) => {
          if (e instanceof SmsError && e.optedOut) this.db.prepare("UPDATE users SET notify_sms = 0 WHERE id = ?").run(u.id); // replied STOP
          console.error("match text failed:", e instanceof Error ? e.message : e);
        }),
      );
    }
  }
}
