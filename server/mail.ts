import { randomUUID } from "node:crypto";
import { LEGAL } from "../src/shared/legal";
import type { DB } from "./db";

// Outgoing email.
//
// - "resend": real delivery through Resend's HTTP API. Used when RESEND_API_KEY
//   and MAIL_FROM are set (MAIL_FROM must be on a domain verified in Resend).
// - "outbox": development stand-in. Emails are stored in the database and shown
//   at /dev/mail instead of being sent. Refused in production unless a test
//   deployment opts in with ALLOW_TEST_EMAIL=1 (anyone could read it there).
// - null: email is off. Features still work; links just aren't emailed.

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
}

export interface Mailer {
  name: "resend" | "outbox";
  send(msg: Email): Promise<void>;
}

export class ResendMailer implements Mailer {
  name = "resend" as const;
  constructor(
    private apiKey: string,
    private from: string,
  ) {}
  async send(msg: Email) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: this.from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html, headers: msg.headers }),
    });
    if (!res.ok) throw new Error(`Resend refused the email (${res.status}): ${(await res.text()).slice(0, 300)}`);
  }
}

export interface OutboxRow {
  id: string;
  to_email: string;
  subject: string;
  text: string;
  html: string;
  created_at: number;
}

export class OutboxMailer implements Mailer {
  name = "outbox" as const;
  constructor(private db: DB) {}
  async send(msg: Email) {
    this.db
      .prepare("INSERT INTO email_outbox (id, to_email, subject, text, html, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), msg.to, msg.subject, msg.text, msg.html, Date.now());
    // Keep the outbox small.
    this.db.exec("DELETE FROM email_outbox WHERE id NOT IN (SELECT id FROM email_outbox ORDER BY created_at DESC LIMIT 200)");
  }
  list(limit = 50): OutboxRow[] {
    return this.db.prepare("SELECT * FROM email_outbox ORDER BY created_at DESC, rowid DESC LIMIT ?").all(limit) as unknown as OutboxRow[];
  }
}

export function mailerFromEnv(db: DB, env: NodeJS.ProcessEnv = process.env): Mailer | null {
  if (env.RESEND_API_KEY) {
    if (!env.MAIL_FROM) throw new Error('MAIL_FROM is required with RESEND_API_KEY, e.g. "Ordinal <noreply@yourdomain.com>".');
    return new ResendMailer(env.RESEND_API_KEY, env.MAIL_FROM);
  }
  if (env.NODE_ENV === "production" && env.ALLOW_TEST_EMAIL !== "1") return null;
  return new OutboxMailer(db);
}

/** Sends without failing the request that triggered it; delivery problems are logged. */
export function sendQuietly(mailer: Mailer | null, msg: Email | null) {
  if (!mailer || !msg) return;
  mailer.send(msg).catch((e) => console.error("email failed:", e instanceof Error ? e.message : e));
}

// ---- Templates ----

/** Emails that promote an event must carry a mailing address (CAN-SPAM). Empty until legal.ts is filled in. */
const POSTAL = LEGAL.address.startsWith("[") ? "" : `${LEGAL.company}, ${LEGAL.address}`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function money(cents: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
}

interface Layout {
  to: string;
  subject: string;
  heading: string;
  /** Paragraphs of plain text. */
  lines: string[];
  button?: { label: string; url: string };
  /** Optional table rows (label, value) shown under the text. */
  rows?: [string, string][];
  total?: [string, string];
  footer: string;
}

function layout(l: Layout): Email {
  const p = (s: string) => `<p style="margin:0 0 14px;line-height:1.5">${esc(s)}</p>`;
  const rows = l.rows?.length
    ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin:4px 0 16px">${l.rows
        .map(([a, b]) => `<tr><td style="padding:6px 0;border-bottom:1px solid #cddeda">${esc(a)}</td><td style="padding:6px 0;border-bottom:1px solid #cddeda;text-align:right;white-space:nowrap">${esc(b)}</td></tr>`)
        .join("")}${l.total ? `<tr><td style="padding:8px 0;font-weight:700">${esc(l.total[0])}</td><td style="padding:8px 0;text-align:right;font-weight:700">${esc(l.total[1])}</td></tr>` : ""}</table>`
    : "";
  const button = l.button
    ? `<p style="margin:20px 0"><a href="${esc(l.button.url)}" style="background:#122d28;color:#f0f7f5;text-decoration:none;padding:12px 20px;border-radius:14px;display:inline-block;font-weight:600">${esc(l.button.label)}</a></p>
       <p style="margin:0 0 14px;font-size:13px;color:#4f615d">Or paste this link into your browser:<br><span style="word-break:break-all">${esc(l.button.url)}</span></p>`
    : "";
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f0f7f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#122d28">
<div style="max-width:520px;margin:0 auto;padding:24px">
<div style="font-weight:700;font-size:18px;letter-spacing:-0.02em;margin-bottom:16px;display:flex;align-items:center;gap:8px"><span style="display:inline-block;width:24px;height:24px;border-radius:7px;background:#122d28;color:#d5fc65;text-align:center;line-height:24px;font-size:14px">O</span>Ordinal</div>
<div style="background:#fff;border-radius:22px;padding:24px">
<h1 style="font-size:20px;margin:0 0 16px">${esc(l.heading)}</h1>
${l.lines.map(p).join("\n")}${rows}${button}
</div>
<p style="font-size:12px;color:#4f615d;margin:16px 4px">${esc(l.footer)}</p>
</div></body></html>`;
  const text = [
    l.heading,
    "",
    ...l.lines.flatMap((s) => [s, ""]),
    ...(l.rows ?? []).map(([a, b]) => `${a}: ${b}`),
    ...(l.total ? [`${l.total[0]}: ${l.total[1]}`, ""] : l.rows?.length ? [""] : []),
    ...(l.button ? [`${l.button.label}: ${l.button.url}`, ""] : []),
    "--",
    l.footer,
  ].join("\n");
  return { to: l.to, subject: l.subject, text, html };
}

export const emails = {
  leagueJoined: (
    to: string,
    j: { name: string; league: string; addedBy: string | null; when: string; where: string; firstNight: string | null; weeks: number; format?: string; feeCents?: number; url: string },
  ) =>
    layout({
      to,
      subject: `You're in: ${j.league}`,
      heading: `You're in ${j.league}`,
      lines: [
        `Hi ${j.name}, ${j.addedBy ? `${j.addedBy} added you to ${j.league}` : `you joined ${j.league}`}. See you on the courts!`,
        "Each session, the organizer checks in who's there, and you'll get new partners every round. Every game you win counts toward the season standings.",
        ...(j.feeCents ? ["This league has a season fee. Open the league to pay it, or pay the organizer."] : []),
      ],
      rows: [
        ...(j.firstNight ? [["Next session", j.firstNight] as [string, string]] : []),
        ...(j.when ? [["When", j.when] as [string, string]] : []),
        ...(j.where ? [["Where", j.where] as [string, string]] : []),
        ...(j.format ? [["Format", j.format] as [string, string]] : []),
        ["Season", `${j.weeks} week${j.weeks === 1 ? "" : "s"}`],
        ...(j.feeCents ? [["Season fee", money(j.feeCents, "usd")] as [string, string]] : []),
      ],
      button: { label: "Open the league", url: j.url },
      footer: "Can't make it after all? Open the league and choose Leave league.",
    }),

  match: (to: string, name: string, m: { tournament: string; text: string; details: string[]; url: string | null }) =>
    layout({
      to,
      subject: m.text,
      heading: m.text,
      lines: [`Hi ${name},`, ...m.details, m.tournament].filter(Boolean),
      button: m.url ? { label: "Open in Ordinal", url: m.url } : undefined,
      footer: "You get these because you turned on match emails. Turn them off on your Account page in Ordinal.",
    }),

  directorApplication: (to: string, a: { name: string; club: string; isNew: boolean; about: string; url: string }) =>
    layout({
      to,
      subject: `${a.name} wants to run tournaments on Ordinal`,
      heading: "New Tournament Director application",
      lines: [`${a.name} applied to be a Tournament Director ${a.isNew ? `of a new club, ${a.club}` : `of ${a.club}`}.`, ...(a.about ? [a.about] : [])],
      button: { label: "Review it", url: a.url },
      footer: "You get this because you're a site owner on Ordinal.",
    }),

  photosWaiting: (to: string, a: { url: string }) =>
    layout({
      to,
      subject: "A profile photo needs your OK on Ordinal",
      heading: "Photos to review",
      lines: ["A player's profile photo is waiting for you. Nobody else can see a new photo until you approve it.", "You'll get one email like this each time the list goes from empty to not empty."],
      button: { label: "Review photos", url: a.url },
      footer: "You get this because you're a site owner on Ordinal.",
    }),

  applicationAnswer: (to: string, a: { name: string; club: string; approved: boolean; note: string; url: string }) =>
    layout({
      to,
      subject: a.approved ? `You're approved: ${a.club}` : "About your Tournament Director application",
      heading: a.approved ? "You're a Tournament Director" : "We couldn't approve this one",
      lines: [
        a.approved
          ? `Hi ${a.name}, you're now a Tournament Director of ${a.club}. You can create tournaments and leagues, and invite people to help.`
          : `Hi ${a.name}, we didn't approve your application for ${a.club}. You can still play, sign up for events and follow along.`,
        ...(a.note ? [`A note from us: ${a.note}`] : []),
      ],
      button: { label: a.approved ? "Open your club" : "See your application", url: a.url },
      footer: "You get this because you applied to be a Tournament Director on Ordinal.",
    }),

  clubInvite: (to: string, i: { inviter: string; club: string; role: string; url: string }) =>
    layout({
      to,
      subject: `${i.inviter} invited you to ${i.club} on Ordinal`,
      heading: `Join ${i.club}`,
      lines: [
        `${i.inviter} invited you to join ${i.club}. Your role: ${i.role}.`,
        "Open the link to accept. Sign in (or create an account) with this email address.",
      ],
      button: { label: "View invite", url: i.url },
      footer: "This link works for 14 days. If you weren't expecting it, ignore this email.",
    }),

  spotOffer: (to: string, o: { name: string; division: string; tournament: string; window: string; url: string }) =>
    layout({
      to,
      subject: `A spot opened in ${o.division}: claim it within ${o.window}`,
      heading: "A spot opened up for your team",
      lines: [
        `Hi ${o.name}, a spot opened in ${o.division} at ${o.tournament}, and your team is next on the waitlist.`,
        `It's held for you for ${o.window}. Claim it before then, or it goes to the next team on the waitlist.`,
        "Once you claim it, each player pays their share to lock it in.",
      ],
      button: { label: "Claim your spot now", url: o.url },
      footer: "You got this because your team joined the waitlist. If you no longer want the spot, open the link and pass so the next team can have it.",
    }),

  clubNews: (to: string, n: { name: string; club: string; tournament: string; when: string; divisions: string[]; url: string; unsubscribeUrl: string }) => ({
    ...layout({
      to,
      subject: `${n.club}: registration is open for ${n.tournament}`,
      heading: `${n.tournament} is open for registration`,
      lines: [
        `Hi ${n.name}, ${n.club} just opened registration for ${n.tournament}${n.when ? ` (${n.when})` : ""}.`,
        ...(n.divisions.length ? [`Divisions: ${n.divisions.join(", ")}.`] : []),
        "Spots go in the order players sign up.",
      ],
      button: { label: "Register now", url: n.url },
      footer: [`You got this because you follow ${n.club} on Ordinal.`, `Stop these emails (no sign-in needed): ${n.unsubscribeUrl}`, POSTAL].filter(Boolean).join(" "),
    }),
    // Lets mail apps show their own Unsubscribe button.
    headers: { "List-Unsubscribe": `<${n.unsubscribeUrl}>` },
  }),

  verify: (to: string, name: string, url: string) =>
    layout({
      to,
      subject: "Confirm your email for Ordinal",
      heading: `Welcome, ${name}`,
      lines: ["Confirm this is your email address so we can send you password resets, team invites and receipts.", "If you aren't signed in, we'll ask for your password."],
      button: { label: "Confirm email", url },
      footer: "This link works for 3 days. If you didn't create an Ordinal account, don't confirm. Just ignore this email.",
    }),

  reset: (to: string, name: string, url: string) =>
    layout({
      to,
      subject: "Reset your Ordinal password",
      heading: "Reset your password",
      lines: [`Hi ${name}, someone (hopefully you) asked to reset the password for this account.`],
      button: { label: "Choose a new password", url },
      footer: "This link works for 1 hour and only once. If you didn't ask for it, ignore this email; your password hasn't changed.",
    }),

  invite: (to: string, i: { captain: string; division: string; tournament: string; feeCents: number; currency: string; url: string }) =>
    layout({
      to,
      subject: `${i.captain} invited you to play ${i.division}`,
      heading: "You've been invited to a team",
      lines: [
        `${i.captain} wants you as their partner in ${i.division} at ${i.tournament}.`,
        i.feeCents > 0 ? `The fee for this bracket is ${money(i.feeCents, i.currency)} per player.` : "",
        "Open the link to accept or decline. You'll need an Ordinal account (it takes a minute to make one).",
      ].filter(Boolean),
      button: { label: "View invite", url: i.url },
      footer: `You got this because ${i.captain} entered your email when registering. If you don't know them, ignore this email.`,
    }),

  receipt: (
    to: string,
    r: { name: string; tournament: string; orderId: string; paidAt: number; timeZone: string; currency: string; method: string; items: { description: string; amountCents: number; refunded: boolean }[]; url: string; button?: string },
  ) => {
    const paid = r.items.filter((i) => !i.refunded);
    const refunded = r.items.filter((i) => i.refunded);
    const total = paid.reduce((s, i) => s + i.amountCents, 0);
    const test = r.method === "Test payment";
    return layout({
      to,
      subject: `${test ? "Test receipt" : "Receipt"} for ${r.tournament}: ${money(total, r.currency)}`,
      heading: test ? "Test payment: no money was taken" : "Payment received",
      lines: [
        `Thanks, ${r.name}. Here's your receipt for ${r.tournament}.`,
        `Paid ${new Date(r.paidAt).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: r.timeZone, timeZoneName: "short" })} · ${r.method} · Receipt ${r.orderId.slice(0, 8).toUpperCase()}`,
        ...(refunded.length
          ? [`${refunded.map((i) => i.description).join(", ")} ${refunded.length === 1 ? "was" : "were"} already paid or no longer needed, so ${money(refunded.reduce((s, i) => s + i.amountCents, 0), r.currency)} was refunded.`]
          : []),
      ],
      rows: r.items.map((i) => [i.refunded ? `${i.description} (refunded)` : i.description, money(i.amountCents, r.currency)]),
      total: ["Total paid", money(total, r.currency)],
      button: { label: r.button ?? "See your registration", url: r.url },
      footer: "Keep this email for your records.",
    });
  },
};
