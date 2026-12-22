import type { ClubPayouts, PayoutState } from "../src/shared/api";
import type { DB } from "./db";
import type { PaymentProvider } from "./payments";
import { HttpError } from "./tournaments";
import { clubRoleOf } from "./clubs";

// Club payouts through Stripe Connect: onboarding, status, and where a
// tournament's card payments go (and what Ordinal keeps).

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
  if (clubRoleOf(db, club.id, userId) !== "admin") throw new HttpError(403, `Only ${club.name}'s admins can set up payouts.`);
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

/**
 * Where a tournament's card payments go. No club: the platform keeps them (as
 * before clubs). A club: its connected account, which must be ready.
 */
export function payoutTarget(db: DB, tid: string, provider: PaymentProvider | null): PayoutTarget {
  const t = db.prepare("SELECT club_id FROM tournaments WHERE id = ?").get(tid) as { club_id: string | null } | undefined;
  return clubPayoutTarget(db, t?.club_id ?? null, provider);
}

export type PayoutTarget = { club: null } | { club: { name: string; state: PayoutState; accountId: string | null } };

/** The same, for whatever a club runs (tournaments and leagues). */
export function clubPayoutTarget(db: DB, clubId: string | null, provider: PaymentProvider | null): PayoutTarget {
  const r = clubId
    ? (db.prepare("SELECT id, slug, name, stripe_account_id, charges_enabled, payouts_enabled, details_submitted FROM clubs WHERE id = ?").get(clubId) as ClubPayRow | undefined)
    : undefined;
  if (!r) return { club: null };
  const state = stateOf(r, provider);
  return { club: { name: r.name, state, accountId: state === "ready" ? r.stripe_account_id : null } };
}

/**
 * Ordinal's fee for this order: once per player per tournament (or league season), never more
 * than the order. Waived if the player already has a fee-bearing payment here
 * that hasn't been fully refunded.
 */
export function feeForOrder(db: DB, tid: string, userId: string, totalCents: number, feeCents: number): number {
  const charged = db
    .prepare(
      `SELECT 1 FROM orders o WHERE o.tournament_id = ? AND o.user_id = ? AND o.status = 'paid' AND o.platform_fee_cents > 0
       AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.status = 'paid') LIMIT 1`,
    )
    .get(tid, userId);
  return charged ? 0 : Math.min(feeCents, totalCents);
}

/** Ordinal's fees kept on a tournament: each order's fee in proportion to what wasn't refunded. */
export function feesKept(db: DB, tid: string): number {
  const rows = db
    .prepare(
      `SELECT o.amount_cents AS amount, o.platform_fee_cents AS fee,
              COALESCE((SELECT SUM(i.amount_cents) FROM order_items i WHERE i.order_id = o.id AND i.status = 'paid'), 0) AS kept
       FROM orders o WHERE o.tournament_id = ? AND o.status = 'paid' AND o.platform_fee_cents > 0`,
    )
    .all(tid) as { amount: number; fee: number; kept: number }[];
  return rows.reduce((s, r) => s + (r.amount > 0 ? Math.round((r.fee * r.kept) / r.amount) : 0), 0);
}
