import { randomUUID } from "node:crypto";
import type { DB } from "./db";

// Outgoing text messages (SMS).
//
// - "twilio": real delivery through Twilio's REST API. Used when
//   TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are set, plus either
//   TWILIO_MESSAGING_SERVICE_SID (recommended) or TWILIO_FROM (a Twilio number).
// - "outbox": development stand-in. Texts are stored in the database and shown
//   at /dev/mail next to emails. Refused in production unless a test deployment
//   opts in with ALLOW_TEST_SMS=1.
// - null: texting is off. The app hides the option.

export interface Sms {
  /** E.164, e.g. +15551234567 */
  to: string;
  body: string;
}

export interface SmsSender {
  name: "twilio" | "outbox";
  send(msg: Sms): Promise<void>;
}

/** A send that failed; `optedOut` = the number replied STOP, so stop texting it. */
export class SmsError extends Error {
  constructor(
    message: string,
    public optedOut = false,
  ) {
    super(message);
  }
}

export class TwilioSms implements SmsSender {
  name = "twilio" as const;
  constructor(
    private sid: string,
    private token: string,
    private from: { messagingServiceSid?: string; number?: string },
  ) {}
  async send(msg: Sms) {
    const form = new URLSearchParams({ To: msg.to, Body: msg.body });
    if (this.from.messagingServiceSid) form.set("MessagingServiceSid", this.from.messagingServiceSid);
    else form.set("From", this.from.number!);
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.sid)}/Messages.json`, {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`${this.sid}:${this.token}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
      body: form,
    });
    if (res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { code?: number; message?: string };
    // 21610: the recipient replied STOP. 21614/21211: not a mobile/valid number.
    throw new SmsError(`Twilio refused the text (${res.status}${body.code ? `, code ${body.code}` : ""}): ${body.message ?? ""}`.trim(), body.code === 21610);
  }
}

export interface SmsOutboxRow {
  id: string;
  to_phone: string;
  body: string;
  created_at: number;
}

export class OutboxSms implements SmsSender {
  name = "outbox" as const;
  constructor(private db: DB) {}
  async send(msg: Sms) {
    this.db.prepare("INSERT INTO sms_outbox (id, to_phone, body, created_at) VALUES (?, ?, ?, ?)").run(randomUUID(), msg.to, msg.body, Date.now());
    this.db.exec("DELETE FROM sms_outbox WHERE id NOT IN (SELECT id FROM sms_outbox ORDER BY created_at DESC LIMIT 200)");
  }
  list(limit = 50): SmsOutboxRow[] {
    return this.db.prepare("SELECT * FROM sms_outbox ORDER BY created_at DESC, rowid DESC LIMIT ?").all(limit) as unknown as SmsOutboxRow[];
  }
}

export function smsFromEnv(db: DB, env: NodeJS.ProcessEnv = process.env): SmsSender | null {
  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) {
    if (!env.TWILIO_MESSAGING_SERVICE_SID && !env.TWILIO_FROM) throw new Error("Set TWILIO_MESSAGING_SERVICE_SID or TWILIO_FROM (your Twilio number) to send texts.");
    return new TwilioSms(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, { messagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID, number: env.TWILIO_FROM });
  }
  if (env.NODE_ENV === "production" && env.ALLOW_TEST_SMS !== "1") return null;
  return new OutboxSms(db);
}

/**
 * A phone number in E.164 form, or null if it doesn't look like one.
 * 10 digits (or 11 starting with 1) are taken as US/Canada numbers; anything
 * else needs a leading + and country code.
 */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^[+\d\s().-]{7,25}$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) return digits.length >= 8 && digits.length <= 15 && digits[0] !== "0" ? `+${digits}` : null;
  if (digits.length === 10 && /^[2-9]/.test(digits)) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1") && /^[2-9]/.test(digits[1])) return `+${digits}`;
  return null;
}

/** "+15551234567" → "(555) 123-4567"; other countries as given. */
export function formatPhone(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}
