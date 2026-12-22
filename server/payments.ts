import { randomBytes } from "node:crypto";
import Stripe from "stripe";
import { SERVICE_FEE_CENTS } from "../src/shared/api";

// Payment providers.
//
// - "stripe": real Stripe Checkout. Used when STRIPE_SECRET_KEY is set. Stripe
//   hosts the card form, so card details never touch this server. Payment is
//   confirmed only by Stripe's signed webhook, never by the browser redirect.
// - "test": a local stand-in for development. The "payment page" is a button
//   in this app that marks the order paid. It is refused in production.
//
// Live keys (sk_live_...) are refused unless ALLOW_LIVE_PAYMENTS=1, so a
// development machine can't take real money by accident.
//
// Every online payment goes to a club, on the club's own Stripe account (Stripe
// Connect direct charges). The club is the seller: Stripe takes its card fees
// from the club, and refunds and disputes come out of the club's balance. The
// player pays Ordinal's service fee on top, and Stripe sends it to Ordinal as an
// application fee, so Ordinal never pays card fees out of it. Stripe pays clubs
// out to their bank on its own schedule; the club manages that in its Stripe
// dashboard. Because the payment lives on the club's account, Stripe reports it
// to the Connect webhook endpoint ("Events from: Connected accounts").

export interface CheckoutRequest {
  orderId: string;
  currency: string;
  customerEmail: string;
  /** Everything the player pays, Ordinal's service fee included. */
  lineItems: { name: string; amountCents: number }[];
  successUrl: string;
  cancelUrl: string;
  /** The club's Stripe account, which takes the payment, and Ordinal's part of it. */
  club: { accountId: string; serviceFeeCents: number };
}

export interface RefundOptions {
  /** The club's Stripe account that took the payment; the refund comes out of its balance. */
  accountId: string | null;
  /** How much of the refund is Ordinal's service fee, which Ordinal gives back to the club. */
  serviceFeeCents: number;
}

export interface ConnectStatus {
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
}

/** Stripe Connect: onboarding clubs so they can be paid. */
export interface ConnectApi {
  createAccount(c: { email: string; clubName: string; clubId: string; url: string }): Promise<string>;
  onboardingUrl(accountId: string, returnUrl: string, refreshUrl: string): Promise<string>;
  /** Live status from the provider; null = the provider doesn't track it (test mode keeps it in the database). */
  status(accountId: string): Promise<ConnectStatus | null>;
  /** Where the club sees its balance and payouts; null = none in this mode. */
  dashboardUrl(accountId: string): Promise<string | null>;
}

export interface PaymentProvider {
  name: "stripe" | "test";
  createCheckout(req: CheckoutRequest): Promise<{ url: string; providerRef: string }>;
  refund(paymentRef: string | null, amountCents: number, opts: RefundOptions): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Absent = clubs can't be paid directly on this setup. */
  connect?: ConnectApi;
}

export class TestProvider implements PaymentProvider {
  name = "test" as const;
  async createCheckout(req: CheckoutRequest) {
    return { url: `/pay/test/${req.orderId}`, providerRef: `test_${req.orderId}` };
  }
  async refund(_paymentRef: string | null, _amountCents: number, _opts: RefundOptions): Promise<{ ok: true } | { ok: false; error: string }> {
    return { ok: true as const };
  }
  // Test payouts: the "Stripe onboarding" is a page in this app (/pay/test/connect/<club>).
  connect: ConnectApi = {
    createAccount: async () => `acct_test_${randomBytes(8).toString("hex")}`,
    onboardingUrl: async (_accountId, returnUrl) => `/pay/test/connect?return=${encodeURIComponent(returnUrl)}`,
    status: async () => null,
    dashboardUrl: async () => null,
  };
}

export class StripeProvider implements PaymentProvider {
  name = "stripe" as const;
  readonly stripe: Stripe;
  constructor(
    secretKey: string,
    readonly webhookSecret: string,
    /** Connect webhooks (account.updated) are signed with their own secret. */
    readonly connectWebhookSecret: string | null = null,
    stripe?: Stripe,
  ) {
    this.stripe = stripe ?? new Stripe(secretKey);
  }
  async createCheckout(req: CheckoutRequest) {
    const session = await this.stripe.checkout.sessions.create(
      {
      mode: "payment",
      customer_email: req.customerEmail,
      client_reference_id: req.orderId,
      metadata: { orderId: req.orderId },
      payment_intent_data: {
        metadata: { orderId: req.orderId },
        ...(req.club.serviceFeeCents > 0 && { application_fee_amount: req.club.serviceFeeCents }),
      },
      line_items: req.lineItems.map((li) => ({
        quantity: 1,
        price_data: { currency: req.currency, unit_amount: li.amountCents, product_data: { name: li.name } },
      })),
      success_url: req.successUrl,
      cancel_url: req.cancelUrl,
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60, // 1 hour
      },
      { stripeAccount: req.club.accountId },
    );
    if (!session.url) throw new Error("Stripe did not return a checkout URL");
    return { url: session.url, providerRef: session.id };
  }
  async refund(paymentRef: string | null, amountCents: number, opts: RefundOptions) {
    if (!paymentRef || !opts.accountId) return { ok: false as const, error: "No Stripe payment to refund." };
    try {
      // Stripe would give back a share of the service fee in proportion; Ordinal's
      // rule is all or nothing, so that part is returned separately below.
      await this.stripe.refunds.create({ payment_intent: paymentRef, amount: amountCents, refund_application_fee: false }, { stripeAccount: opts.accountId });
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "Stripe refund failed." };
    }
    // The player has their money back. If returning Ordinal's part to the club fails,
    // that's between Ordinal and the club: log it so it can be fixed in Stripe.
    if (opts.serviceFeeCents > 0)
      await this.returnServiceFee(paymentRef, opts.accountId, opts.serviceFeeCents).catch((e) =>
        console.error(`Couldn't return the ${opts.serviceFeeCents} cent service fee on ${paymentRef} to ${opts.accountId}:`, e instanceof Error ? e.message : e),
      );
    return { ok: true as const };
  }
  private async returnServiceFee(paymentRef: string, accountId: string, cents: number) {
    const pi = await this.stripe.paymentIntents.retrieve(paymentRef, { expand: ["latest_charge"] }, { stripeAccount: accountId });
    const charge = typeof pi.latest_charge === "string" ? null : pi.latest_charge;
    const fee = typeof charge?.application_fee === "string" ? charge.application_fee : charge?.application_fee?.id;
    if (!fee) throw new Error("No application fee on this payment.");
    await this.stripe.applicationFees.createRefund(fee, { amount: cents });
  }
  connect: ConnectApi = {
    createAccount: async (c) => {
      const account = await this.stripe.accounts.create({
        // The club has its own full Stripe account: it pays Stripe's card fees and Stripe
        // covers unpaid negative balances. None of this can be changed after it's created.
        controller: {
          fees: { payer: "account" },
          losses: { payments: "stripe" },
          requirement_collection: "stripe",
          stripe_dashboard: { type: "full" },
        },
        email: c.email,
        business_profile: { name: c.clubName, url: c.url, mcc: "7941" }, // sports clubs / promoters
        capabilities: { card_payments: { requested: true } },
        metadata: { clubId: c.clubId },
      });
      return account.id;
    },
    onboardingUrl: async (accountId, returnUrl, refreshUrl) =>
      (await this.stripe.accountLinks.create({ account: accountId, type: "account_onboarding", return_url: returnUrl, refresh_url: refreshUrl })).url,
    status: async (accountId) => {
      const a = await this.stripe.accounts.retrieve(accountId);
      return { chargesEnabled: !!a.charges_enabled, payoutsEnabled: !!a.payouts_enabled, detailsSubmitted: !!a.details_submitted };
    },
    dashboardUrl: async () => "https://dashboard.stripe.com/", // full accounts sign in to Stripe directly
  };
  /** Verifies the Stripe-Signature header (platform or Connect endpoint secret). Throws if the payload wasn't sent by Stripe. */
  verifyWebhook(rawBody: Buffer, signature: string | undefined): Stripe.Event {
    try {
      return this.stripe.webhooks.constructEvent(rawBody, signature ?? "", this.webhookSecret);
    } catch (e) {
      if (!this.connectWebhookSecret) throw e;
      return this.stripe.webhooks.constructEvent(rawBody, signature ?? "", this.connectWebhookSecret);
    }
  }
}

export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): PaymentProvider | null {
  const key = env.STRIPE_SECRET_KEY;
  if (key) {
    if (key.startsWith("sk_live_") && env.ALLOW_LIVE_PAYMENTS !== "1")
      throw new Error("Refusing to start with a live Stripe key. Set ALLOW_LIVE_PAYMENTS=1 if you really mean to take real payments.");
    if (!env.STRIPE_WEBHOOK_SECRET) throw new Error("STRIPE_WEBHOOK_SECRET is required with STRIPE_SECRET_KEY.");
    // Payments happen on the clubs' accounts, so without this one no payment would ever be confirmed.
    if (!env.STRIPE_CONNECT_WEBHOOK_SECRET) throw new Error("STRIPE_CONNECT_WEBHOOK_SECRET is required with STRIPE_SECRET_KEY (a webhook endpoint for events from connected accounts).");
    return new StripeProvider(key, env.STRIPE_WEBHOOK_SECRET, env.STRIPE_CONNECT_WEBHOOK_SECRET);
  }
  // No fake payments in production, unless a test deployment opts in explicitly.
  if (env.NODE_ENV === "production" && env.ALLOW_TEST_PAYMENTS !== "1") return null;
  return new TestProvider();
}

/** Ordinal's service fee per player per tournament or league season, in cents (PLATFORM_FEE_CENTS, default $5). */
export function platformFeeFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PLATFORM_FEE_CENTS;
  if (raw === undefined || raw === "") return SERVICE_FEE_CENTS;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 10_000) throw new Error("PLATFORM_FEE_CENTS must be a whole number of cents between 0 and 10000.");
  return n;
}
