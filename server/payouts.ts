import { randomUUID } from "node:crypto";
import { SERVICE_FEE_LABEL, type ClubPayouts, type PayoutState } from "../src/shared/api";
import type { DB } from "./db";
import type { PaymentProvider } from "./payments";
import { HttpError } from "./tournaments";
import { clubRolesOf } from "./clubs";

// Club payouts through Stripe Connect: onboarding, status, and where a
// tournament's or league's card payments go, and Ordinal's service fee.

type ClubPayRow = {
  id: string;
  slug: string;
  name: string;
  stripe_account_id: string | null;
  charges_enabled: number;
  payouts_enabled: number;
  details_submitted: number;
};

const clubRow = (db: DB, slug: unknown) => {
  const r = typeof slug === "string" ? (db.prepare("SELECT id, slug, name, stripe_account_id, charges_enabled, payouts_enabled, details_submitted FROM clubs WHERE slug = ?").get(slug) as ClubPayRow | undefined) : undefined;
  if (!r) throw new HttpError(404, "Club not found.");
  return r;
};

/** Test accounts only work with the test provider; a real Stripe setup ignores them. */
const usable = (provider: PaymentProvider | null, accountId: string | null) =>
  !!accountId && !!provider?.connect && (provider.name === "test") === accountId.startsWith("acct_test_");

function stateOf(r: ClubPayRow, provider: PaymentProvider | null): PayoutState {
  if (!usable(provider, r.stripe_account_id)) return "none";
  return r.charges_enabled ? "ready" : "incomplete";
}

function requireAdmin(db: DB, club: ClubPayRow, userId: string) {
  if (!clubRolesOf(db, club.id, userId).includes("admin")) throw new HttpError(403, `Only ${club.name}'s admins can set up payouts.`);
}

function saveStatus(db: DB, clubId: string, s: { chargesEnabled: boolean; payoutsEnabled: boolean; detailsSubmitted: boolean }) {
  db.prepare("UPDATE clubs SET charges_enabled = ?, payouts_enabled = ?, details_submitted = ? WHERE id = ?").run(
    s.chargesEnabled ? 1 : 0,
    s.payoutsEnabled ? 1 : 0,
    s.detailsSubmitted ? 1 : 0,
    clubId,
  );
}

/** Payout status for a club's admins (refreshed from Stripe while setup isn't finished). */
export async function clubPayouts(db: DB, slug: unknown, userId: string, provider: PaymentProvider | null, feeCents: number): Promise<ClubPayouts> {
  let club = clubRow(db, slug);
  requireAdmin(db, club, userId);
  if (provider?.connect && usable(provider, club.stripe_account_id) && !(club.charges_enabled && club.payouts_enabled)) {
    const live = await provider.connect.status(club.stripe_account_id!).catch(() => null);
    if (live) {
      saveStatus(db, club.id, live);
      club = clubRow(db, slug);
    }
  }
  return {
    available: !!provider?.connect,
    mode: provider?.name ?? "off",
    state: stateOf(club, provider),
    chargesEnabled: !!club.charges_enabled,
    payoutsEnabled: !!club.payouts_enabled,
    detailsSubmitted: !!club.details_submitted,
    feeCents,
  };
}

/** Starts (or continues) Stripe onboarding. Returns the URL to send the admin to. */
export async function startOnboarding(db: DB, slug: unknown, user: { id: string; email: string }, provider: PaymentProvider | null, baseUrl: string): Promise<string> {
  const club = clubRow(db, slug);
  requireAdmin(db, club, user.id);
  if (!provider?.connect) throw new HttpError(503, "Online payments aren't set up on this site.");
  let accountId = usable(provider, club.stripe_account_id) ? club.stripe_account_id! : null;
  if (!accountId) {
    accountId = await provider.connect.createAccount({ email: user.email, clubName: club.name, clubId: club.id, url: `${baseUrl}/clubs/${club.slug}` });
    db.prepare("UPDATE clubs SET stripe_account_id = ?, charges_enabled = 0, payouts_enabled = 0, details_submitted = 0 WHERE id = ?").run(accountId, club.id);
  }
  const back = `${baseUrl}/clubs/${encodeURIComponent(club.slug)}`;
  const url = await provider.connect.onboardingUrl(accountId, `${back}?payouts=done`, `${back}?payouts=retry`);
  // The test onboarding page needs to know which club it's for.
  return provider.name === "test" ? `/pay/test/connect/${encodeURIComponent(club.slug)}?return=${encodeURIComponent(`/clubs/${club.slug}?payouts=done`)}` : url;
}

export async function dashboardLink(db: DB, slug: unknown, userId: string, provider: PaymentProvider | null): Promise<string | null> {
  const club = clubRow(db, slug);
  requireAdmin(db, club, userId);
  if (!provider?.connect || !usable(provider, club.stripe_account_id)) throw new HttpError(400, "Set up payouts first.");
  return provider.connect.dashboardUrl(club.stripe_account_id!);
}

/** Test mode only: the stand-in for finishing Stripe's onboarding form. */
export function finishTestOnboarding(db: DB, slug: unknown, userId: string, provider: PaymentProvider | null) {
  if (provider?.name !== "test") throw new HttpError(404, "Not found.");
  const club = clubRow(db, slug);
  requireAdmin(db, club, userId);
  if (!club.stripe_account_id?.startsWith("acct_test_")) throw new HttpError(400, "Start payout setup from the club page first.");
  saveStatus(db, club.id, { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true });
}

/** Stripe's account.updated webhook. */
export function accountUpdated(db: DB, accountId: string, s: { chargesEnabled: boolean; payoutsEnabled: boolean; detailsSubmitted: boolean }) {
  const club = db.prepare("SELECT id FROM clubs WHERE stripe_account_id = ?").get(accountId) as { id: string } | undefined;
  if (club) saveStatus(db, club.id, s);
}

/** Whether players can pay online for something a club runs, and the club's Stripe account that takes the money. */
export type PayoutTarget =
  | { online: true; club: { name: string; state: PayoutState }; accountId: string }
  /** club null = not run by a club, so there's no Stripe account to pay. */
  | { online: false; club: { name: string; state: PayoutState } | null };

export function payoutTarget(db: DB, tid: string, provider: PaymentProvider | null): PayoutTarget {
  const t = db.prepare("SELECT club_id FROM tournaments WHERE id = ?").get(tid) as { club_id: string | null } | undefined;
  return clubPayoutTarget(db, t?.club_id ?? null, provider);
}

/** The same, for whatever a club runs (tournaments and leagues). */
export function clubPayoutTarget(db: DB, clubId: string | null, provider: PaymentProvider | null): PayoutTarget {
  const r = clubId
    ? (db.prepare("SELECT id, slug, name, stripe_account_id, charges_enabled, payouts_enabled, details_submitted FROM clubs WHERE id = ?").get(clubId) as ClubPayRow | undefined)
    : undefined;
  if (!r) return { online: false, club: null };
  const club = { name: r.name, state: stateOf(r, provider) };
  return club.state === "ready" ? { online: true, club, accountId: r.stripe_account_id! } : { online: false, club };
}

/** Why an online payment can't be taken; `who` is who to pay instead. */
export function notOnlineError(target: PayoutTarget & { online: false }, who: string): HttpError {
  return new HttpError(
    503,
    target.club
      ? `${target.club.name} hasn't finished setting up online payments yet. Pay ${who}, or try again later.`
      : `Online payments aren't available here. Pay ${who}.`,
  );
}

/** The club disconnected Ordinal from its Stripe account: no more online payments until it sets up again. */
export function accountDisconnected(db: DB, accountId: string) {
  db.prepare("UPDATE clubs SET stripe_account_id = NULL, charges_enabled = 0, payouts_enabled = 0, details_submitted = 0 WHERE stripe_account_id = ?").run(accountId);
}

// ---- Ordinal's service fee ----
//
// Players pay it on top of the event's own fees, once per tournament or league
// season, and only when they pay online. It's its own line on the order (kind
// "service_fee"), so the event's money never includes it. A player who gets
// back everything they paid online gets it back too.

/** The service fee to add to this player's next online payment: nothing if they've already paid it here. */
export function serviceFeeDue(db: DB, orderKey: string, userId: string, feeCents: number): number {
  return paidServiceFees(db, orderKey, userId).length ? 0 : feeCents;
}

export function paidServiceFees(db: DB, orderKey: string, userId: string): { id: string; order_id: string; amount_cents: number }[] {
  return db
    .prepare(
      `SELECT i.id, i.order_id, i.amount_cents FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.tournament_id = ? AND o.user_id = ? AND i.kind = 'service_fee' AND i.status = 'paid'`,
    )
    .all(orderKey, userId) as { id: string; order_id: string; amount_cents: number }[];
}

export function addServiceFee(db: DB, orderId: string, cents: number) {
  if (cents > 0)
    db.prepare("INSERT INTO order_items (id, order_id, kind, member_id, description, amount_cents) VALUES (?, ?, 'service_fee', NULL, ?, ?)").run(randomUUID(), orderId, SERVICE_FEE_LABEL, cents);
}

/** Ordinal's service fees on a tournament or league, less the ones given back. */
export function feesKept(db: DB, orderKey: string): number {
  const r = db
    .prepare("SELECT COALESCE(SUM(i.amount_cents), 0) AS c FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.tournament_id = ? AND i.kind = 'service_fee' AND i.status = 'paid'")
    .get(orderKey) as { c: number };
  return r.c;
}
