// League fees: one season fee per player, paid by card or to the organizer.
// Who may do what is checked in leagues.ts; this file moves the money, using the
// same orders, club payouts and service fee as tournaments.
//
// - Someone who joins is on the roster right away and shows as unpaid until they pay.
// - Changing the fee never touches players who have already paid.
// - Leaving before the first night starts refunds the fee. After that it's up to the organizer.

import { randomUUID } from "node:crypto";
import { SERVICE_FEE_LABEL, type PublicUser } from "../src/shared/api";
import type { LeagueFeeAdmin, LeagueFeeStatus, LeagueFeeView } from "../src/shared/league";
import { tx, type DB } from "./db";
import { inLeague, leagueFeePaid, leagueOrderKey } from "./leagueOrders";
import type { PaymentProvider } from "./payments";
import { addServiceFee, clubPayoutTarget, feesKept, notOnlineError, serviceFeeDue } from "./payouts";
import { cancelOrder, markOrderPaid, refundItem, type ItemRow } from "./registration";
import { HttpError } from "./tournaments";

export interface FeeLeague {
  id: string;
  name: string;
  club_id: string | null;
  fee_cents: number;
}

const CURRENCY = "usd";

const isWaived = (db: DB, leagueId: string, userId: string) =>
  !!(db.prepare("SELECT fee_waived FROM league_players WHERE league_id = ? AND user_id = ?").get(leagueId, userId) as { fee_waived: number } | undefined)?.fee_waived;

export function feeStatus(db: DB, l: FeeLeague, userId: string): LeagueFeeStatus | null {
  if (leagueFeePaid(db, l.id, userId)) return "paid";
  if (l.fee_cents <= 0 || !inLeague(db, l.id, userId)) return null;
  return isWaived(db, l.id, userId) ? "waived" : "due";
}

/** Leaving refunds the fee until the first night starts (or its date has passed). */
export function refundsOpen(db: DB, leagueId: string, today: string): boolean {
  const r = db
    .prepare("SELECT MIN(date) AS first, SUM(status != 'planned') AS started FROM league_nights WHERE league_id = ?")
    .get(leagueId) as { first: string | null; started: number | null };
  return !r.started && (r.first === null || today <= r.first);
}

/** What a player sees about the fee. */
export function feeView(db: DB, l: FeeLeague, userId: string | undefined, provider: PaymentProvider | null, today: string, platformFeeCents: number): LeagueFeeView {
  const target = clubPayoutTarget(db, l.club_id, provider);
  return {
    mine: userId ? feeStatus(db, l, userId) : null,
    online: !provider ? "off" : target.online ? "ready" : target.club ? "setup" : "noClub",
    serviceFeeCents: !target.online ? 0 : userId ? serviceFeeDue(db, leagueOrderKey(l.id), userId, platformFeeCents) : platformFeeCents,
    club: target.club?.name ?? null,
    refundOnLeave: refundsOpen(db, l.id, today),
  };
}

interface PaidRow extends ItemRow {
  user_id: string;
  name: string;
  provider: string;
}
const paidItems = (db: DB, leagueId: string) =>
  db
    .prepare(
      `SELECT i.*, o.user_id, o.provider, u.name FROM order_items i JOIN orders o ON o.id = i.order_id JOIN users u ON u.id = o.user_id
       WHERE o.tournament_id = ? AND i.kind = 'league_fee' AND i.status = 'paid' ORDER BY o.paid_at`,
    )
    .all(leagueOrderKey(leagueId)) as unknown as PaidRow[];

/** What the organizer sees: who has paid, and the totals. */
export function feeAdmin(db: DB, l: FeeLeague): LeagueFeeAdmin {
  const roster = db.prepare("SELECT user_id, fee_waived FROM league_players WHERE league_id = ?").all(l.id) as { user_id: string; fee_waived: number }[];
  const paid = new Map(paidItems(db, l.id).map((i) => [i.user_id, i]));
  const here = new Set(roster.map((r) => r.user_id));
  const method = (i: PaidRow) => (i.provider === "manual" ? ("organizer" as const) : ("card" as const));
  const players: LeagueFeeAdmin["players"] = {};
  for (const r of roster) {
    const i = paid.get(r.user_id);
    if (i) players[r.user_id] = { status: "paid", paidCents: i.amount_cents, method: method(i) };
    else if (l.fee_cents > 0) players[r.user_id] = { status: r.fee_waived ? "waived" : "due", paidCents: 0, method: null };
  }
  const refunded = db
    .prepare("SELECT COALESCE(SUM(i.amount_cents), 0) AS n FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.tournament_id = ? AND i.kind = 'league_fee' AND i.status = 'refunded'")
    .get(leagueOrderKey(l.id)) as { n: number };
  return {
    players,
    departed: [...paid.values()].filter((i) => !here.has(i.user_id)).map((i) => ({ userId: i.user_id, name: i.name, paidCents: i.amount_cents, method: method(i) })),
    collectedCents: [...paid.values()].reduce((s, i) => s + i.amount_cents, 0),
    refundedCents: refunded.n,
    ordinalFeesCents: feesKept(db, leagueOrderKey(l.id)),
  };
}

function newOrder(db: DB, l: FeeLeague, userId: string, provider: string, note: string, account: string | null, serviceFeeCents: number, now: number): { id: string; description: string } {
  const id = randomUUID();
  const description = `${l.name}: league fee${note}`;
  db.prepare(
    "INSERT INTO orders (id, tournament_id, user_id, amount_cents, currency, status, provider, created_at, destination_account, platform_fee_cents) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)",
  ).run(id, leagueOrderKey(l.id), userId, l.fee_cents + serviceFeeCents, CURRENCY, provider, now, account, serviceFeeCents);
  db.prepare("INSERT INTO order_items (id, order_id, kind, member_id, description, amount_cents) VALUES (?, ?, 'league_fee', NULL, ?, ?)").run(randomUUID(), id, description, l.fee_cents);
  addServiceFee(db, id, serviceFeeCents);
  return { id, description };
}

/** Closes a player's unfinished checkouts. (If one is paid anyway, markOrderPaid refunds what isn't owed.) */
function cancelPending(db: DB, leagueId: string, userId: string) {
  const open = db.prepare("SELECT id FROM orders WHERE tournament_id = ? AND user_id = ? AND status = 'pending'").all(leagueOrderKey(leagueId), userId) as { id: string }[];
  for (const o of open) cancelOrder(db, o.id);
}

const mustOwe = (db: DB, l: FeeLeague, userId: string, message: string) => {
  if (feeStatus(db, l, userId) !== "due") throw new HttpError(400, message);
};

export async function checkoutLeague(
  db: DB,
  l: FeeLeague,
  user: PublicUser,
  provider: PaymentProvider | null,
  baseUrl: string,
  platformFeeCents: number,
  now = Date.now(),
): Promise<{ url: string; orderId: string }> {
  mustOwe(db, l, user.id, "You have nothing to pay for this league.");
  if (!provider) throw new HttpError(503, "Online payments aren't set up. Pay the league's organizer.");
  const target = clubPayoutTarget(db, l.club_id, provider);
  if (!target.online) throw notOnlineError(target, "the organizer");
  const fee = serviceFeeDue(db, leagueOrderKey(l.id), user.id, platformFeeCents);
  const order = tx(db, () => {
    cancelPending(db, l.id, user.id);
    return newOrder(db, l, user.id, provider.name, "", target.accountId, fee, now);
  });
  const back = `${baseUrl}/leagues/${encodeURIComponent(l.id)}`;
  const session = await provider.createCheckout({
    orderId: order.id,
    currency: CURRENCY,
    customerEmail: user.email,
    lineItems: [{ name: order.description, amountCents: l.fee_cents }, ...(fee > 0 ? [{ name: SERVICE_FEE_LABEL, amountCents: fee }] : [])],
    successUrl: `${back}?paid=${order.id}`,
    cancelUrl: `${back}?canceled=${order.id}`,
    club: { accountId: target.accountId, serviceFeeCents: fee },
  });
  db.prepare("UPDATE orders SET provider_ref = ? WHERE id = ?").run(session.providerRef, order.id);
  return { url: session.url, orderId: order.id };
}

/** The organizer took the money themselves (cash, Venmo, check). Returns the order, for the receipt. */
export async function markLeaguePaid(db: DB, l: FeeLeague, userId: string, now = Date.now()): Promise<string> {
  mustOwe(db, l, userId, "That player has nothing to pay.");
  const order = tx(db, () => {
    cancelPending(db, l.id, userId);
    return newOrder(db, l, userId, "manual", " (paid to the organizer)", null, 0, now);
  });
  await markOrderPaid(db, order.id, null, null, now);
  return order.id;
}

export function setWaived(db: DB, l: FeeLeague, userId: string, waived: boolean) {
  if (!inLeague(db, l.id, userId)) throw new HttpError(404, "That player isn't in this league.");
  if (waived) mustOwe(db, l, userId, "That player has nothing to pay.");
  db.prepare("UPDATE league_players SET fee_waived = ? WHERE league_id = ? AND user_id = ?").run(waived ? 1 : 0, l.id, userId);
  if (waived) cancelPending(db, l.id, userId);
}

/** Refunds on their way to the provider, so a double tap can't send one twice. */
const refunding = new Set<string>();

/** Gives a player's fee back. `error` says why the provider refused; the payment then still counts as paid. */
export async function refundLeagueFee(db: DB, leagueId: string, userId: string, provider: PaymentProvider | null): Promise<{ refundedCents: number; error: string | null }> {
  let refundedCents = 0;
  let error: string | null = null;
  for (const i of paidItems(db, leagueId).filter((x) => x.user_id === userId && !refunding.has(x.id))) {
    refunding.add(i.id);
    try {
      const r = await refundItem(db, i, provider);
      if (r.error) error = r.error;
      refundedCents += r.refundedCents;
    } finally {
      refunding.delete(i.id);
    }
  }
  return { refundedCents, error };
}

/** After someone comes off the roster: closes open checkouts and, if asked, refunds. */
export async function settleDeparture(db: DB, leagueId: string, userId: string, refund: boolean, provider: PaymentProvider | null) {
  cancelPending(db, leagueId, userId);
  return refund ? refundLeagueFee(db, leagueId, userId, provider) : { refundedCents: 0, error: null };
}

/** A season still to be played can't be deleted while it's holding players' money. */
export function deleteBlocker(db: DB, leagueId: string, today: string): string | null {
  const n = paidItems(db, leagueId).length;
  if (!n) return null;
  const left = db.prepare("SELECT 1 FROM league_nights WHERE league_id = ? AND status != 'done' AND date >= ?").get(leagueId, today);
  return left ? `${n} player${n === 1 ? " has" : "s have"} paid for this season. Refund ${n === 1 ? "them" : "them all"} on the Players tab before you delete the league.` : null;
}
