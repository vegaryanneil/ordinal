import { describe, expect, it } from "vitest";
import { providerFromEnv } from "./payments";

// Deployment switches: payments must never fall back to fake checkout in
// production unless a test deployment asks for it, and live keys stay blocked.

describe("payment provider from environment", () => {
  it("uses test mode in development", () => {
    expect(providerFromEnv({})?.name).toBe("test");
  });
  it("is off in production unless test payments are explicitly allowed", () => {
    expect(providerFromEnv({ NODE_ENV: "production" })).toBeNull();
    expect(providerFromEnv({ NODE_ENV: "production", ALLOW_TEST_PAYMENTS: "1" })?.name).toBe("test");
  });
  it("refuses live Stripe keys unless allowed", () => {
    expect(() => providerFromEnv({ STRIPE_SECRET_KEY: "sk_live_x", STRIPE_WEBHOOK_SECRET: "whsec_x", ALLOW_TEST_PAYMENTS: "1" })).toThrow(/live Stripe key/);
  });
});
