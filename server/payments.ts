import Stripe from "stripe";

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

export interface CheckoutRequest {
  orderId: string;
  currency: string;
  customerEmail: string;
  lineItems: { name: string; amountCents: number }[];
  successUrl: string;
  cancelUrl: string;
}

export interface PaymentProvider {
  name: "stripe" | "test";
  createCheckout(req: CheckoutRequest): Promise<{ url: string; providerRef: string }>;
  refund(paymentRef: string | null, amountCents: number): Promise<{ ok: true } | { ok: false; error: string }>;
}

export class TestProvider implements PaymentProvider {
  name = "test" as const;
  async createCheckout(req: CheckoutRequest) {
    return { url: `/pay/test/${req.orderId}`, providerRef: `test_${req.orderId}` };
  }
  async refund() {
    return { ok: true as const };
  }
}

export class StripeProvider implements PaymentProvider {
  name = "stripe" as const;
  readonly stripe: Stripe;
  constructor(
    secretKey: string,
    readonly webhookSecret: string,
  ) {
    this.stripe = new Stripe(secretKey);
  }
  async createCheckout(req: CheckoutRequest) {
    const session = await this.stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: req.customerEmail,
      client_reference_id: req.orderId,
      metadata: { orderId: req.orderId },
      payment_intent_data: { metadata: { orderId: req.orderId } },
      line_items: req.lineItems.map((li) => ({
        quantity: 1,
        price_data: { currency: req.currency, unit_amount: li.amountCents, product_data: { name: li.name } },
      })),
      success_url: req.successUrl,
      cancel_url: req.cancelUrl,
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60, // 1 hour
    });
    if (!session.url) throw new Error("Stripe did not return a checkout URL");
    return { url: session.url, providerRef: session.id };
  }
  async refund(paymentRef: string | null, amountCents: number) {
    if (!paymentRef) return { ok: false as const, error: "No Stripe payment to refund." };
    try {
      await this.stripe.refunds.create({ payment_intent: paymentRef, amount: amountCents });
      return { ok: true as const };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "Stripe refund failed." };
    }
  }
  /** Verifies the Stripe-Signature header. Throws if the payload wasn't sent by Stripe. */
  verifyWebhook(rawBody: Buffer, signature: string | undefined): Stripe.Event {
    return this.stripe.webhooks.constructEvent(rawBody, signature ?? "", this.webhookSecret);
  }
}

export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): PaymentProvider | null {
  const key = env.STRIPE_SECRET_KEY;
  if (key) {
    if (key.startsWith("sk_live_") && env.ALLOW_LIVE_PAYMENTS !== "1")
      throw new Error("Refusing to start with a live Stripe key. Set ALLOW_LIVE_PAYMENTS=1 if you really mean to take real payments.");
    if (!env.STRIPE_WEBHOOK_SECRET) throw new Error("STRIPE_WEBHOOK_SECRET is required with STRIPE_SECRET_KEY.");
    return new StripeProvider(key, env.STRIPE_WEBHOOK_SECRET);
  }
  // No fake payments in production, unless a test deployment opts in explicitly.
  if (env.NODE_ENV === "production" && env.ALLOW_TEST_PAYMENTS !== "1") return null;
  return new TestProvider();
}
