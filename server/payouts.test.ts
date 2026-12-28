import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app";
import { createUser, findUserByEmail } from "./auth";
import { createClub } from "./clubs";
import { openDb, type DB } from "./db";
import { platformFeeFromEnv, providerFromEnv, StripeProvider, TestProvider, type CheckoutRequest, type RefundOptions } from "./payments";

const ADDR = { street: "1 Test Way", city: "Austin", state: "TX", postalCode: "78701" };
/** The other details every new tournament needs. */
const DETAILS = { venue: "Test Courts", startDate: "2099-03-06", endDate: "2099-03-07" };

// Club payouts through Stripe Connect: onboarding, money routed to the club,
// Ordinal's service fee on top, and refunds from the club's balance.

const PW = "test-password-1";
const FEE = 500;

/** The test provider (with test onboarding), recording checkouts and refunds. */
class RecordingProvider extends TestProvider {
  checkouts: CheckoutRequest[] = [];
  refunds: { ref: string | null; cents: number; opts?: RefundOptions }[] = [];
  async createCheckout(req: CheckoutRequest) {
    this.checkouts.push(req);
    return super.createCheckout(req);
  }
  async refund(ref: string | null, cents: number, opts?: RefundOptions) {
    this.refunds.push({ ref, cents, opts });
    return { ok: true as const };
  }
}

let db: DB;
let server: Server;
let base: string;
const provider = new RecordingProvider();

class Client {
  cookie = "";
  async req(method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  }
  static async as(email: string) {
    const c = new Client();
    await c.req("POST", "/api/auth/login", { email, password: PW });
    return c;
  }
}

let admin: Client, staff: Client, pat: Client;
let tid = "";
const R = (p = "") => `/api/tournaments/${tid}/registration${p}`;
const fmt = { format: "se", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 } };

beforeAll(async () => {
  db = openDb(":memory:");
  for (const u of ["admin", "staff", "pat"]) await createUser(db, `${u}@example.test`, u, PW);
  db.prepare("UPDATE users SET email_verified_at = 1, phone = printf('+1555%07d', rowid)").run();
  const made = createApp(db, { requireAccount: false, payments: provider, platformFeeCents: FEE });
  server = createServer(made.app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  [admin, staff, pat] = await Promise.all(["admin", "staff", "pat"].map((u) => Client.as(`${u}@example.test`)));
  createClub(db, findUserByEmail(db, "admin@example.test")!.id, { name: "River Club", color: "#0f766e" });
  const inv = await admin.req("POST", "/api/clubs/river-club/invites", { email: "staff@example.test", roles: ["co_director"] });
  expect(inv.json.ok).toBe(true);
  const pending = (await staff.req("GET", "/api/clubs/mine")).json.invites;
  await staff.req("POST", `/api/club-invites/pending/${pending[0].id}/accept`, {});
  tid = (await admin.req("POST", "/api/tournaments", { address: ADDR, ...DETAILS, name: "River Open", courts: 4, club: "river-club" })).json.tournament.id;
  await admin.req("PUT", R("/settings"), { open: true, entryFeeCents: 1000, refundUntil: null, holdHours: 48 });
});

afterAll(() => server?.close());

/** Pat registers (singles, so no partner needed) in a new division. */
async function register(name: string) {
  const d = await admin.req("POST", R("/divisions"), { name, teamSize: 1, feeCents: 2500, maxTeams: 8, startsAt: "", format: fmt });
  const r = await pat.req("POST", R("/register"), { divisionId: d.json.id });
  expect(r.json.ok, r.json.error).toBe(true);
  return r.json.entryId as string;
}

describe("club payouts", () => {
  let entry = "";

  it("won't take card payments until the club finishes payout setup", async () => {
    entry = await register("Singles A");
    const co = await pat.req("POST", R("/checkout"), {});
    expect(co.status).toBe(503);
    expect(co.json.error).toMatch(/River Club hasn't finished setting up online payments/);
    expect((await pat.req("GET", R())).json).toMatchObject({ payments: "off", serviceFeeCents: 0 });
    expect((await pat.req("GET", R("/mine"))).json).toMatchObject({ owedCents: 3500, serviceFeeCents: 0 });
    expect((await admin.req("GET", R("/admin"))).json.payout).toEqual({ club: "River Club", state: "none" });
  });

  it("only club admins set up payouts", async () => {
    expect((await staff.req("GET", "/api/clubs/river-club/payouts")).status).toBe(403);
    expect((await staff.req("POST", "/api/clubs/river-club/payouts/onboard", {})).status).toBe(403);
    expect((await pat.req("POST", "/api/payments/test/connect/river-club", {})).status).toBe(403);
    // Test onboarding needs an account started first.
    expect((await admin.req("POST", "/api/payments/test/connect/river-club", {})).json.error).toMatch(/Start payout setup/);

    const s = await admin.req("POST", "/api/clubs/river-club/payouts/onboard", {});
    expect(s.json.url).toMatch(/^\/pay\/test\/connect\/river-club\?return=/);
    expect((await admin.req("GET", "/api/clubs/river-club/payouts")).json.payouts).toMatchObject({ available: true, mode: "test", state: "incomplete", feeCents: FEE });
    await admin.req("POST", "/api/payments/test/connect/river-club", {});
    expect((await admin.req("GET", "/api/clubs/river-club/payouts")).json.payouts).toMatchObject({ state: "ready", chargesEnabled: true, payoutsEnabled: true });
  });

  it("adds Ordinal's fee on top of the club's money, once per player", async () => {
    const account = (db.prepare("SELECT stripe_account_id AS a FROM clubs WHERE slug = 'river-club'").get() as { a: string }).a;
    expect((await pat.req("GET", R())).json).toMatchObject({ payments: "test", serviceFeeCents: FEE });
    expect((await pat.req("GET", R("/mine"))).json).toMatchObject({ owedCents: 3500, serviceFeeCents: FEE });
    const co = await pat.req("POST", R("/checkout"), {});
    expect(co.json.ok, co.json.error).toBe(true);
    expect(provider.checkouts.at(-1)!.club).toEqual({ accountId: account, serviceFeeCents: FEE });
    expect(provider.checkouts.at(-1)!.lineItems).toEqual([
      { name: "Tournament entry fee", amountCents: 1000 },
      { name: "Singles A", amountCents: 2500 },
      { name: "Ordinal service fee", amountCents: FEE },
    ]);
    expect((await pat.req("GET", `/api/payments/test/${co.json.orderId}`)).json.order.amountCents).toBe(3500 + FEE);
    await pat.req("POST", `/api/payments/test/${co.json.orderId}`, { action: "pay" });

    // A second bracket in the same tournament: no second fee.
    await register("Singles B");
    const co2 = await pat.req("POST", R("/checkout"), {});
    expect(provider.checkouts.at(-1)).toMatchObject({ club: { serviceFeeCents: 0 }, lineItems: [{ name: "Singles B", amountCents: 2500 }] });
    await pat.req("POST", `/api/payments/test/${co2.json.orderId}`, { action: "pay" });

    const view = (await admin.req("GET", R("/admin"))).json;
    expect(view.collectedCents).toBe(1000 + 2500 + 2500);
    expect(view.feesCents).toBe(FEE);
    expect(view.payout).toEqual({ club: "River Club", state: "ready" });
    const d = (await admin.req("GET", R("/dashboard"))).json.dashboard;
    expect(d.money).toMatchObject({ grossCents: 6000, onlineCents: 6000, feesCents: FEE });
    expect(d.payout.toClubCents).toBe(6000);
  });

  it("refunds from the club's account, and gives the fee back only once nothing paid online is left", async () => {
    const account = (db.prepare("SELECT stripe_account_id AS a FROM clubs WHERE slug = 'river-club'").get() as { a: string }).a;
    // Out of Singles A: its bracket fee comes back. Pat is still in Singles B, so the entry and service fees stay.
    const w = await pat.req("POST", R(`/entries/${entry}/withdraw`), {});
    expect(w.json).toMatchObject({ ok: true, refundedCents: 2500, errors: [] });
    expect(provider.refunds).toEqual([{ ref: expect.any(String), cents: 2500, opts: { accountId: account, serviceFeeCents: 0 } }]);
    expect((await admin.req("GET", R("/admin"))).json.feesCents).toBe(FEE);

    // Out of Singles B too: everything comes back, with the service fee on the payment it was part of.
    provider.refunds = [];
    const other = (await pat.req("GET", R("/mine"))).json.entries.find((e: { state: string }) => e.state === "active").id;
    expect((await pat.req("POST", R(`/entries/${other}/withdraw`), {})).json).toMatchObject({ refundedCents: 2500 + 1000 + FEE, errors: [] });
    expect(provider.refunds.map((r) => [r.cents, r.opts!.serviceFeeCents])).toEqual([[2500, 0], [1000 + FEE, FEE]]);
    expect((await admin.req("GET", R("/admin"))).json).toMatchObject({ feesCents: 0, collectedCents: 0, refundedCents: 6000 });
  });

  it("charges the fee again on a new sign-up after a full refund, and returns it from an earlier payment", async () => {
    const first = await register("Singles C");
    const co = await pat.req("POST", R("/checkout"), {});
    expect(provider.checkouts.at(-1)!.club.serviceFeeCents).toBe(FEE);
    await pat.req("POST", `/api/payments/test/${co.json.orderId}`, { action: "pay" });
    await admin.req("PUT", R("/settings"), { entryFeeCents: 0 }); // so the later payment has only a bracket fee
    db.prepare("UPDATE order_items SET status = 'void' WHERE kind = 'entry_fee' AND status = 'paid'").run();
    const second = await register("Singles D");
    const co2 = await pat.req("POST", R("/checkout"), {});
    await pat.req("POST", `/api/payments/test/${co2.json.orderId}`, { action: "pay" });
    await pat.req("POST", R(`/entries/${first}/withdraw`), {});
    provider.refunds = [];
    expect((await pat.req("POST", R(`/entries/${second}/withdraw`), {})).json.refundedCents).toBe(2500 + FEE);
    // Two payments, so two refunds: the bracket fee, then the service fee from the first payment.
    expect(provider.refunds.map((r) => [r.ref, r.cents, r.opts!.serviceFeeCents])).toEqual([
      [`test_pay_${co2.json.orderId}`, 2500, 0],
      [`test_pay_${co.json.orderId}`, FEE, FEE],
    ]);
  });

  it("charges no fee for desk payments", async () => {
    await register("Singles E");
    const before = (await admin.req("GET", R("/admin"))).json;
    const member = before.divisions.find((d: { name: string }) => d.name === "Singles E").entries[0];
    await admin.req("POST", R(`/entries/${member.id}/admin`), { action: "markPaid", memberId: member.members[0].memberId });
    expect((await admin.req("GET", R("/admin"))).json).toMatchObject({ feesCents: 0, collectedCents: before.collectedCents + 2500 });
    expect((await pat.req("GET", R("/mine"))).json).toMatchObject({ owedCents: 0, serviceFeeCents: 0 });
  });

  it("doesn't take online payments for a tournament with no club", async () => {
    db.prepare("UPDATE users SET site_role = 'director' WHERE email = 'admin@example.test'").run();
    const t = (await admin.req("POST", "/api/tournaments", { address: ADDR, ...DETAILS, name: "Site Open", courts: 2 })).json.tournament.id;
    await admin.req("PUT", `/api/tournaments/${t}/registration/settings`, { open: true, entryFeeCents: 500, refundUntil: null, holdHours: 48 });
    const d = await admin.req("POST", `/api/tournaments/${t}/registration/divisions`, { name: "Open", teamSize: 1, feeCents: 0, maxTeams: 4, startsAt: "", format: fmt });
    await pat.req("POST", `/api/tournaments/${t}/registration/register`, { divisionId: d.json.id });
    expect((await pat.req("GET", `/api/tournaments/${t}/registration`)).json).toMatchObject({ payments: "off", serviceFeeCents: 0 });
    const co = await pat.req("POST", `/api/tournaments/${t}/registration/checkout`, {});
    expect(co.status).toBe(503);
    expect(co.json.error).toMatch(/Pay the director at check-in/);
    expect((await admin.req("GET", `/api/tournaments/${t}/registration/admin`)).json.payout).toBe(null);
  });
});

describe("Stripe Connect calls", () => {
  const calls: Record<string, unknown[][]> = {};
  const rec = (name: string, out: unknown) => async (...args: unknown[]) => ((calls[name] ??= []).push(args), out);
  const fake = {
    checkout: { sessions: { create: rec("checkout", { id: "cs_1", url: "https://checkout.stripe.test/cs_1" }) } },
    refunds: { create: rec("refund", {}) },
    paymentIntents: { retrieve: rec("intent", { latest_charge: { application_fee: "fee_1" } }) },
    applicationFees: { createRefund: rec("feeRefund", {}) },
    accounts: { create: rec("account", { id: "acct_123" }) },
    accountLinks: { create: rec("link", { url: "https://connect.stripe.test/setup" }) },
  } as unknown as Stripe;
  const stripe = new StripeProvider("sk_test_x", "whsec_x", null, fake);
  const order = (serviceFeeCents: number): CheckoutRequest => ({
    orderId: "o1",
    currency: "usd",
    customerEmail: "p@example.test",
    lineItems: [{ name: "Entry", amountCents: 3500 }],
    successUrl: "https://x/ok",
    cancelUrl: "https://x/no",
    club: { accountId: "acct_123", serviceFeeCents },
  });

  it("charges on the club's own account, so the club pays Stripe's card fee", async () => {
    await stripe.createCheckout(order(500));
    await stripe.createCheckout(order(0));
    expect(calls.checkout.map((c) => c[1])).toEqual([{ stripeAccount: "acct_123" }, { stripeAccount: "acct_123" }]);
    expect(calls.checkout.map((c) => (c[0] as { payment_intent_data: unknown }).payment_intent_data)).toEqual([
      { metadata: { orderId: "o1" }, application_fee_amount: 500 },
      { metadata: { orderId: "o1" } },
    ]);
  });

  it("refunds on the club's account, and returns exactly Ordinal's part of it", async () => {
    expect(await stripe.refund("pi_1", 1000, { accountId: "acct_123", serviceFeeCents: 0 })).toEqual({ ok: true });
    expect(calls.feeRefund).toBeUndefined();
    await stripe.refund("pi_2", 3000, { accountId: "acct_123", serviceFeeCents: 500 });
    expect(calls.refund).toEqual([
      [{ payment_intent: "pi_1", amount: 1000, refund_application_fee: false }, { stripeAccount: "acct_123" }],
      [{ payment_intent: "pi_2", amount: 3000, refund_application_fee: false }, { stripeAccount: "acct_123" }],
    ]);
    expect(calls.feeRefund).toEqual([["fee_1", { amount: 500 }]]);
    expect((await stripe.refund("pi_3", 500, { accountId: null, serviceFeeCents: 0 })).ok).toBe(false);
  });

  it("gives clubs their own full Stripe account that pays its fees", async () => {
    const id = await stripe.connect.createAccount({ email: "a@example.test", clubName: "River Club", clubId: "c1", url: "https://x/clubs/river-club" });
    expect(id).toBe("acct_123");
    expect(calls.account[0][0]).toMatchObject({
      controller: { fees: { payer: "account" }, losses: { payments: "stripe" }, requirement_collection: "stripe", stripe_dashboard: { type: "full" } },
    });
    expect(calls.account[0][0]).not.toHaveProperty("type"); // Stripe refuses type and controller together
    expect(await stripe.connect.onboardingUrl(id, "https://x/back", "https://x/retry")).toBe("https://connect.stripe.test/setup");
    expect(calls.link[0][0]).toEqual({ account: "acct_123", type: "account_onboarding", return_url: "https://x/back", refresh_url: "https://x/retry" });
  });

  it("reads the fee from the environment, and needs the webhook secret payments arrive on", () => {
    expect(platformFeeFromEnv({})).toBe(500);
    expect(platformFeeFromEnv({ PLATFORM_FEE_CENTS: "250" })).toBe(250);
    expect(() => platformFeeFromEnv({ PLATFORM_FEE_CENTS: "2.5" })).toThrow();
    expect(() => providerFromEnv({ STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x" })).toThrow(/STRIPE_CONNECT_WEBHOOK_SECRET/);
  });
});

describe("Stripe webhook", () => {
  it("only counts a payment from the club's own account, for the right amount", async () => {
    const stripe = new StripeProvider("sk_test_x", "whsec_platform", "whsec_connect");
    const sdb = openDb(":memory:");
    const user = await createUser(sdb, "pay@example.test", "Pay", PW);
    sdb.prepare("INSERT INTO clubs (id, slug, name, color, created_by, created_at, stripe_account_id, charges_enabled) VALUES ('c1', 'c-one', 'C One', '#0f766e', ?, 1, 'acct_club', 1)").run(user.id);
    sdb.prepare("INSERT INTO orders (id, tournament_id, user_id, amount_cents, currency, status, provider, created_at, destination_account, platform_fee_cents) VALUES ('o1', 't1', ?, 3000, 'usd', 'pending', 'stripe', 1, 'acct_club', 500)").run(user.id);
    const s = createServer(createApp(sdb, { payments: stripe }).app);
    await new Promise<void>((r) => s.listen(0, r));
    const send = async (type: string, account: string | undefined, object: object) => {
      const payload = JSON.stringify({ id: "evt_1", object: "event", type, account, data: { object } });
      const res = await fetch(`http://localhost:${(s.address() as AddressInfo).port}/api/payments/stripe/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": stripe.stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_connect" }) },
        body: payload,
      });
      expect(res.status).toBe(200);
      return (sdb.prepare("SELECT status FROM orders WHERE id = 'o1'").get() as { status: string }).status;
    };
    const paid = (amount: number) => ({ id: "cs_1", object: "checkout.session", metadata: { orderId: "o1" }, payment_status: "paid", payment_intent: "pi_1", amount_total: amount });
    expect(await send("checkout.session.completed", "acct_other", paid(3000))).toBe("pending"); // another club's own checkout
    expect(await send("checkout.session.completed", undefined, paid(3000))).toBe("pending");
    expect(await send("checkout.session.expired", "acct_other", paid(3000))).toBe("pending");
    expect(await send("checkout.session.completed", "acct_club", paid(100))).toBe("pending");
    expect(await send("checkout.session.completed", "acct_club", paid(3000))).toBe("paid");
    await send("account.application.deauthorized", "acct_club", { id: "ca_1", object: "application" });
    expect(sdb.prepare("SELECT stripe_account_id AS a, charges_enabled AS c FROM clubs").get()).toEqual({ a: null, c: 0 });
    s.close();
  });
});
