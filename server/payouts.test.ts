import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { platformFeeFromEnv, StripeProvider, TestProvider, type CheckoutRequest, type RefundOptions } from "./payments";

const ADDR = { street: "1 Test Way", city: "Austin", state: "TX", postalCode: "78701" };

// Club payouts through Stripe Connect: onboarding, money routed to the club,
// Ordinal's fee, and refunds pulled back from the club.

const PW = "test-password-1";
const FEE = 300;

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
  await admin.req("POST", "/api/clubs", { name: "River Club", color: "#0f766e" });
  const inv = await admin.req("POST", "/api/clubs/river-club/invites", { email: "staff@example.test", role: "staff" });
  expect(inv.json.ok).toBe(true);
  const pending = (await staff.req("GET", "/api/clubs/mine")).json.invites;
  await staff.req("POST", `/api/club-invites/pending/${pending[0].id}/accept`, {});
  tid = (await admin.req("POST", "/api/tournaments", { address: ADDR, name: "River Open", courts: 4, club: "river-club" })).json.tournament.id;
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

  it("sends the player's payment to the club and keeps Ordinal's fee once per player", async () => {
    const account = (db.prepare("SELECT stripe_account_id AS a FROM clubs WHERE slug = 'river-club'").get() as { a: string }).a;
    const co = await pat.req("POST", R("/checkout"), {});
    expect(co.json.ok, co.json.error).toBe(true);
    expect(provider.checkouts.at(-1)!.destination).toEqual({ accountId: account, feeCents: FEE, statementName: "River Club" });
    await pat.req("POST", `/api/payments/test/${co.json.orderId}`, { action: "pay" });

    // A second bracket in the same tournament: no second fee.
    await register("Singles B");
    const co2 = await pat.req("POST", R("/checkout"), {});
    expect(provider.checkouts.at(-1)!.destination).toMatchObject({ feeCents: 0 });
    await pat.req("POST", `/api/payments/test/${co2.json.orderId}`, { action: "pay" });

    const view = (await admin.req("GET", R("/admin"))).json;
    expect(view.collectedCents).toBe(1000 + 2500 + 2500);
    expect(view.feesCents).toBe(FEE);
    expect(view.payout).toEqual({ club: "River Club", state: "ready" });
  });

  it("refunds a withdrawal from the club's account, with Ordinal's fee in proportion", async () => {
    // Withdrawing Singles A refunds its 2500 bracket fee (the entry fee stays: Pat is still in Singles B).
    const w = await pat.req("POST", R(`/entries/${entry}/withdraw`), {});
    expect(w.json.ok, w.json.error).toBe(true);
    expect(provider.refunds).toEqual([{ ref: expect.any(String), cents: 2500, opts: { connected: true } }]);
    // The first order was 3500 with a 300 fee; 1000 of it is still paid, so 300 × 1000/3500 ≈ 86 of the fee stays.
    expect((await admin.req("GET", R("/admin"))).json.feesCents).toBe(86);
  });

  it("keeps tournaments without a club paying the site, with no fee", async () => {
    db.prepare("UPDATE users SET site_role = 'director' WHERE email = 'admin@example.test'").run();
    const t = (await admin.req("POST", "/api/tournaments", { address: ADDR, name: "Site Open", courts: 2 })).json.tournament.id;
    await admin.req("PUT", `/api/tournaments/${t}/registration/settings`, { open: true, entryFeeCents: 500, refundUntil: null, holdHours: 48 });
    const d = await admin.req("POST", `/api/tournaments/${t}/registration/divisions`, { name: "Open", teamSize: 1, feeCents: 0, maxTeams: 4, startsAt: "", format: fmt });
    await pat.req("POST", `/api/tournaments/${t}/registration/register`, { divisionId: d.json.id });
    expect((await pat.req("POST", `/api/tournaments/${t}/registration/checkout`, {})).json.ok).toBe(true);
    expect(provider.checkouts.at(-1)!.destination).toBeUndefined();
    expect((await admin.req("GET", `/api/tournaments/${t}/registration/admin`)).json.payout).toBe(null);
  });
});

describe("Stripe Connect calls", () => {
  const calls: Record<string, unknown[]> = {};
  const rec = (name: string, out: unknown) => async (arg: unknown) => ((calls[name] ??= []).push(arg), out);
  const fake = {
    checkout: { sessions: { create: rec("checkout", { id: "cs_1", url: "https://checkout.stripe.test/cs_1" }) } },
    refunds: { create: rec("refund", {}) },
    accounts: { create: rec("account", { id: "acct_123" }) },
    accountLinks: { create: rec("link", { url: "https://connect.stripe.test/setup" }) },
  } as unknown as Stripe;
  const stripe = new StripeProvider("sk_test_x", "whsec_x", null, fake);

  it("makes a destination charge with Ordinal's application fee", async () => {
    await stripe.createCheckout({
      orderId: "o1",
      currency: "usd",
      customerEmail: "p@example.test",
      lineItems: [{ name: "Entry", amountCents: 3500 }],
      successUrl: "https://x/ok",
      cancelUrl: "https://x/no",
      destination: { accountId: "acct_123", feeCents: 300, statementName: "River Club!" },
    });
    expect((calls.checkout[0] as { payment_intent_data: unknown }).payment_intent_data).toEqual({
      metadata: { orderId: "o1" },
      application_fee_amount: 300,
      transfer_data: { destination: "acct_123" },
      on_behalf_of: "acct_123",
      statement_descriptor_suffix: "River Club",
    });
  });

  it("reverses the transfer and fee on refunds of club payments only", async () => {
    await stripe.refund("pi_1", 1000, { connected: true });
    await stripe.refund("pi_2", 500);
    expect(calls.refund).toEqual([
      { payment_intent: "pi_1", amount: 1000, reverse_transfer: true, refund_application_fee: true },
      { payment_intent: "pi_2", amount: 500 },
    ]);
  });

  it("creates Express accounts and onboarding links", async () => {
    const id = await stripe.connect.createAccount({ email: "a@example.test", clubName: "River Club", clubId: "c1", url: "https://x/clubs/river-club" });
    expect(id).toBe("acct_123");
    expect(calls.account[0]).toMatchObject({ type: "express", capabilities: { card_payments: { requested: true }, transfers: { requested: true } } });
    expect(await stripe.connect.onboardingUrl(id, "https://x/back", "https://x/retry")).toBe("https://connect.stripe.test/setup");
    expect(calls.link[0]).toEqual({ account: "acct_123", type: "account_onboarding", return_url: "https://x/back", refresh_url: "https://x/retry" });
  });

  it("reads the fee from the environment", () => {
    expect(platformFeeFromEnv({})).toBe(300);
    expect(platformFeeFromEnv({ PLATFORM_FEE_CENTS: "250" })).toBe(250);
    expect(() => platformFeeFromEnv({ PLATFORM_FEE_CENTS: "2.5" })).toThrow();
  });
});
