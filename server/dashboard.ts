import type { DirectorDashboard } from "../src/shared/api";
import type { DB } from "./db";
import type { PaymentProvider } from "./payments";
import { payoutTarget } from "./payouts";
import { timeZoneOf, wallClock, zoneAbbr } from "../src/shared/timezones";
import { loadTournament } from "./tournaments";
import { adminView, getSettings, owedFor } from "./registration";

// Director dashboard and CSV exports: revenue, sign-ups over time, payout status.
// Everything here is read-only and built from the registration tables.

export function dashboard(db: DB, tid: string, provider: PaymentProvider | null): DirectorDashboard {
  const admin = adminView(db, tid, provider);
  const settings = getSettings(db, tid);

  // The event's money, split by how it was paid. Ordinal's service fee is on top, so it's left out.
  const items = db
    .prepare(
      `SELECT i.amount_cents AS cents, i.status, COALESCE(i.refunded_at, o.paid_at) AS refunded_at, o.paid_at, o.provider, o.destination_account
       FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.tournament_id = ? AND i.status IN ('paid', 'refunded') AND o.status = 'paid' AND i.kind != 'service_fee'`,
    )
    .all(tid) as { cents: number; status: string; refunded_at: number | null; paid_at: number; provider: string; destination_account: string | null }[];
  const sum = (f: (i: (typeof items)[number]) => boolean) => items.filter(f).reduce((n, i) => n + i.cents, 0);
  const gross = sum(() => true);
  const refunded = sum((i) => i.status === "refunded");
  const kept = (i: (typeof items)[number]) => i.status === "paid";
  const toClub = sum((i) => kept(i) && !!i.destination_account);

  // Still owed by players holding a spot in a division that isn't drawn yet.
  const users = db
    .prepare(
      `SELECT DISTINCT m.user_id FROM entry_members m JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
       WHERE d.tournament_id = ? AND e.state = 'active' AND d.status != 'drawn' AND m.status = 'accepted' AND m.user_id IS NOT NULL`,
    )
    .all(tid) as { user_id: string }[];
  const outstanding = users.reduce((n, u) => n + owedFor(db, tid, u.user_id).reduce((s, o) => s + o.amountCents, 0), 0);

  const entries = admin.divisions.flatMap((d) => d.entries);
  const active = entries.filter((e) => e.state === "active");
  const target = payoutTarget(db, tid, provider);
  const club = target.club ? (db.prepare("SELECT c.slug FROM tournaments t JOIN clubs c ON c.id = t.club_id WHERE t.id = ?").get(tid) as { slug: string }) : null;

  return {
    currency: settings.currency,
    money: {
      grossCents: gross,
      refundedCents: refunded,
      netCents: gross - refunded,
      onlineCents: sum((i) => kept(i) && i.provider !== "manual"),
      deskCents: sum((i) => kept(i) && i.provider === "manual"),
      feesCents: admin.feesCents,
      outstandingCents: outstanding,
    },
    registrations: {
      teams: active.length,
      confirmed: active.filter((e) => e.confirmed).length,
      waitlisted: entries.filter((e) => e.state === "waitlisted").length,
      withdrawn: entries.filter((e) => e.state === "withdrawn").length,
      players: new Set(active.flatMap((e) => e.members.filter((m) => m.status === "accepted").map((m) => m.userId ?? m.memberId))).size,
      spots: admin.divisions.reduce((n, d) => n + d.maxTeams, 0),
    },
    divisions: admin.divisions.map((d) => ({
      id: d.id,
      name: d.name,
      teams: d.entries.filter((e) => e.state === "active").length,
      maxTeams: d.maxTeams,
      confirmed: d.entries.filter((e) => e.state === "active" && e.confirmed).length,
      waitlisted: d.entries.filter((e) => e.state === "waitlisted").length,
      collectedCents: d.collectedCents,
      drawn: d.status === "drawn",
    })),
    signups: entries.map((e) => e.createdAt).sort((a, b) => a - b),
    payments: items.map((i) => ({ at: i.paid_at, cents: i.cents })).sort((a, b) => a.at - b.at),
    refunds: items.filter((i) => i.status === "refunded").map((i) => ({ at: i.refunded_at ?? i.paid_at, cents: i.cents })).sort((a, b) => a.at - b.at),
    payout: {
      club: target.club && club ? { name: target.club.name, slug: club.slug, state: target.club.state } : null,
      toClubCents: toClub,
    },
    paymentsMode: admin.payments,
  };
}

// ---- CSV -------------------------------------------------------------------------

/** One CSV cell. Quotes when needed, and defuses spreadsheet formulas (=, +, -, @ at the start). */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  // BOM so Excel reads UTF-8 names correctly.
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** "2026-12-05 09:00 CST", on the tournament's own clock. */
const clockAt = (db: DB, tid: string) => {
  const zone = timeZoneOf(loadTournament(db, tid)?.state ?? {});
  return (ms: number | null | undefined) => (ms ? `${wallClock(ms, zone).replace("T", " ")} ${zoneAbbr(ms, zone)}` : "");
};
const amount = (cents: number) => (cents / 100).toFixed(2);

/** One row per player per team, every division and state. */
export function registrationsCsv(db: DB, tid: string, provider: PaymentProvider | null): string {
  const iso = clockAt(db, tid);
  const admin = adminView(db, tid, provider);
  const rows: unknown[][] = [];
  for (const d of admin.divisions) {
    let team = 0;
    let wait = 0;
    for (const e of d.entries) {
      const label = e.state === "active" ? `Team ${++team}` : e.state === "waitlisted" ? `Waitlist ${++wait}` : "Withdrawn";
      for (const m of e.members)
        rows.push([
          d.name,
          label,
          e.state,
          e.state === "active" ? (e.confirmed ? "yes" : "no") : "",
          m.role,
          m.name ?? "",
          m.email ?? "",
          m.phone ?? "",
          m.status,
          m.status === "accepted" ? (m.paid ? "yes" : "no") : "",
          amount(m.paidCents),
          iso(e.createdAt),
          e.withdrawnReason ?? "",
        ]);
    }
  }
  return toCsv(
    ["Division", "Team", "State", "Confirmed", "Role", "Name", "Email", "Phone", "Player status", "Paid", "Division fee paid", "Registered", "Withdrawn reason"],
    rows,
  );
}

/** One row per item paid for: what, who, how, and whether it was refunded. */
export function paymentsCsv(db: DB, tid: string): string {
  const iso = clockAt(db, tid);
  const rows = db
    .prepare(
      `SELECT o.id AS order_id, o.paid_at, o.provider, o.currency, o.destination_account,
              u.name, u.email, i.kind, i.description, i.amount_cents AS cents, i.status, i.refunded_at
       FROM order_items i JOIN orders o ON o.id = i.order_id JOIN users u ON u.id = o.user_id
       WHERE o.tournament_id = ? AND o.status = 'paid' AND i.status IN ('paid', 'refunded')
       ORDER BY o.paid_at, o.id, i.rowid`,
    )
    .all(tid) as {
    order_id: string;
    paid_at: number;
    provider: string;
    currency: string;
    destination_account: string | null;
    kind: string;
    name: string;
    email: string;
    description: string;
    cents: number;
    status: string;
    refunded_at: number | null;
  }[];
  return toCsv(
    ["Paid", "Receipt", "Player", "Email", "Item", "Amount", "Currency", "Method", "Status", "Refunded", "Paid to"],
    rows.map((r) => [
      iso(r.paid_at),
      r.order_id.slice(0, 8).toUpperCase(),
      r.name,
      r.email,
      r.description,
      amount(r.cents),
      r.currency.toUpperCase(),
      r.provider === "manual" ? "Desk" : r.provider === "test" ? "Test" : "Card",
      r.status,
      r.status === "refunded" ? iso(r.refunded_at) : "",
      r.kind === "service_fee" ? "Ordinal" : r.provider === "manual" ? "Director (cash)" : r.destination_account ? "Club Stripe account" : "Ordinal",
    ]),
  );
}
