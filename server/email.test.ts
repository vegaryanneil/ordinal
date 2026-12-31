import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { emptyTournament } from "../src/engine/tournament";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { emails, mailerFromEnv, OutboxMailer, type Email, type Mailer } from "./mail";
import { TestProvider } from "./payments";
import { addDirector, createTournament } from "./tournaments";

// Email: verification, password reset, partner invites and receipts, over HTTP.

const TID = "t-mail";
const PW = "test-password-1";

class RecordingMailer implements Mailer {
  name = "outbox" as const;
  sent: Email[] = [];
  async send(m: Email) {
    this.sent.push(m);
  }
  last(to: string) {
    return [...this.sent].reverse().find((m) => m.to === to);
  }
}

let db: DB;
let server: Server;
let base: string;
let mail: RecordingMailer;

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
    return { status: res.status, json: await res.json().catch(() => null) };
  }
  static async as(email: string, password = PW) {
    const c = new Client();
    const r = await c.req("POST", "/api/auth/login", { email, password });
    expect(r.status, r.json?.error).toBe(200);
    return c;
  }
}

/** Pulls the link with the given path prefix out of an email's text. */
const linkIn = (m: Email | undefined, prefix: string) => {
  const match = m?.text.match(new RegExp(`https?://[^\\s]+${prefix}([A-Za-z0-9_-]+)`));
  return match?.[1] ?? "";
};
const flush = () => new Promise((r) => setTimeout(r, 20));

beforeAll(async () => {
  db = openDb(":memory:");
  createTournament(db, emptyTournament({ id: TID, name: "Mail Open", venue: "", dates: "", courts: 2 }));
  for (const u of ["td", "ann", "ben"]) {
    const user = await createUser(db, `${u}@example.test`, u[0].toUpperCase() + u.slice(1), PW);
    if (u === "td") addDirector(db, TID, user.id);
  }
  db.prepare("UPDATE users SET phone = printf('+1555%07d', rowid)").run(); // signing up for events needs a phone
  // Online payments need a club with a (test) Stripe account.
  db.exec("INSERT INTO clubs (id, slug, name, color, created_at, stripe_account_id, charges_enabled) VALUES ('club', 'test-club', 'Test Club', '#0f766e', 1, 'acct_test_club', 1); UPDATE tournaments SET club_id = 'club'");
  mail = new RecordingMailer();
  const made = createApp(db, { requireAccount: false, payments: new TestProvider(), mail, publicUrl: "https://courtside.example" });
  server = createServer(made.app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server?.close());
beforeEach(() => {
  mail.sent = [];
});

describe("email verification", () => {
  it("sends a link on sign-up that confirms the address once", async () => {
    const c = new Client();
    const r = await c.req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "Zoe@Example.test", name: "Zoe", password: PW });
    expect(r.json.ok).toBe(true);
    await flush();
    const m = mail.last("zoe@example.test");
    expect(m?.subject).toMatch(/Confirm your email/);
    expect(m?.html).toContain("https://courtside.example/verify/");
    expect((await c.req("GET", "/api/me")).json.user.emailVerified).toBe(false);

    const token = linkIn(m, "/verify/");
    // The link alone doesn't do it: someone else may have signed up with this address.
    const inbox = new Client();
    const asked = await inbox.req("POST", "/api/auth/verify", { token });
    expect(asked.status).toBe(401);
    expect(asked.json).toMatchObject({ needsPassword: true, email: "zoe@example.test" });
    expect((await inbox.req("POST", "/api/auth/verify", { token, password: "not-the-password" })).status).toBe(401);
    // Being signed in to a different account doesn't count either.
    const other = await Client.as("ann@example.test");
    expect((await other.req("POST", "/api/auth/verify", { token })).json.needsPassword).toBe(true);
    expect((await c.req("GET", "/api/me")).json.user.emailVerified).toBe(false);
    // With the password it works, and signs them in.
    expect((await inbox.req("POST", "/api/auth/verify", { token, password: PW })).json).toMatchObject({ ok: true, email: "zoe@example.test" });
    expect((await inbox.req("GET", "/api/me")).json.user.email).toBe("zoe@example.test");
    expect((await c.req("GET", "/api/me")).json.user.emailVerified).toBe(true);
    // Single use
    expect((await new Client().req("POST", "/api/auth/verify", { token })).status).toBe(400);
    // Already confirmed: nothing more to send
    expect((await c.req("POST", "/api/auth/verify/send", {})).json).toMatchObject({ ok: true, alreadyVerified: true });
  });

  it("resending makes the older link stop working", async () => {
    const ann = await Client.as("ann@example.test");
    await ann.req("POST", "/api/auth/verify/send", {});
    await flush();
    const first = linkIn(mail.last("ann@example.test"), "/verify/");
    await ann.req("POST", "/api/auth/verify/send", {});
    await flush();
    const second = linkIn(mail.last("ann@example.test"), "/verify/");
    expect(first).not.toBe(second);
    expect((await new Client().req("POST", "/api/auth/verify", { token: first })).status).toBe(400);
    // Signed in to the account already: one click, no password.
    expect((await ann.req("POST", "/api/auth/verify", { token: second })).json.ok).toBe(true);
  });

  it("rejects junk tokens", async () => {
    expect((await new Client().req("POST", "/api/auth/verify", { token: "x".repeat(40) })).status).toBe(400);
    expect((await new Client().req("POST", "/api/auth/verify", { token: 42 })).status).toBe(400);
  });
});

describe("password reset", () => {
  it("emails a link that sets a new password, signs out other devices, and works once", async () => {
    const other = await Client.as("ben@example.test");
    const r = await new Client().req("POST", "/api/auth/forgot", { email: "BEN@example.test" });
    expect(r.json.ok).toBe(true);
    await flush();
    const m = mail.last("ben@example.test");
    expect(m?.subject).toMatch(/Reset your Ordinal password/);
    const token = linkIn(m, "/reset/");

    const short = await new Client().req("POST", "/api/auth/reset", { token, password: "short" });
    expect(short.status).toBe(400);

    const fresh = new Client();
    const done = await fresh.req("POST", "/api/auth/reset", { token, password: "brand-new-pass" });
    expect(done.json.ok, done.json.error).toBe(true);
    expect((await fresh.req("GET", "/api/me")).json.user.email).toBe("ben@example.test");
    expect((await fresh.req("GET", "/api/me")).json.user.emailVerified).toBe(true);
    // Old session is gone, old password is gone
    expect((await other.req("GET", "/api/me")).json.user).toBeNull();
    expect((await new Client().req("POST", "/api/auth/login", { email: "ben@example.test", password: PW })).status).toBe(401);
    await Client.as("ben@example.test", "brand-new-pass");
    // Link is single-use
    expect((await new Client().req("POST", "/api/auth/reset", { token, password: "another-pass-1" })).status).toBe(400);
    // Put Ben back for the other tests
    db.prepare("UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE email = 'ann@example.test') WHERE email = 'ben@example.test'").run();
  });

  it("answers the same for unknown emails and sends nothing", async () => {
    const r = await new Client().req("POST", "/api/auth/forgot", { email: "nobody@example.test" });
    expect(r.json.ok).toBe(true);
    await flush();
    expect(mail.sent).toHaveLength(0);
  });

  it("expired reset links don't work", async () => {
    await new Client().req("POST", "/api/auth/forgot", { email: "td@example.test" });
    await flush();
    const token = linkIn(mail.last("td@example.test"), "/reset/");
    db.prepare("UPDATE email_tokens SET expires_at = 1 WHERE purpose = 'reset'").run();
    expect((await new Client().req("POST", "/api/auth/reset", { token, password: "brand-new-pass" })).status).toBe(400);
  });
});

describe("partner invites and receipts", () => {
  it("emails the partner their invite, and each player a receipt when they pay", async () => {
    const td = await Client.as("td@example.test");
    const R = `/api/tournaments/${TID}/registration`;
    await td.req("PUT", `${R}/settings`, { open: true, entryFeeCents: 1000, refundUntil: null, holdHours: 48 });
    const d = await td.req("POST", `${R}/divisions`, {
      name: "Mixed 4.0",
      teamSize: 2,
      feeCents: 3500,
      maxTeams: 4,
      startsAt: "Sat 9:00",
      format: { format: "se", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 } },
    });

    const ann = await Client.as("ann@example.test");
    const reg = await ann.req("POST", `${R}/register`, { divisionId: d.json.id, partnerEmail: "ben@example.test" });
    expect(reg.json).toMatchObject({ ok: true, invitedByEmail: true });
    await flush();
    const invite = mail.last("ben@example.test");
    expect(invite?.subject).toBe("Ann invited you to play Mixed 4.0");
    expect(invite?.text).toContain("Mail Open");
    expect(invite?.text).toContain("$35.00");
    expect(invite?.text).toContain(`https://courtside.example${reg.json.inviteUrl}`);

    // Pay on the test page: receipt lists both fees
    const co = await ann.req("POST", `${R}/checkout`, {});
    await ann.req("POST", `/api/payments/test/${co.json.orderId}`, { action: "pay" });
    await flush();
    const receipt = mail.last("ann@example.test");
    expect(receipt?.subject).toBe("Test receipt for Mail Open: $50.00");
    expect(receipt?.text).toContain("Ordinal service fee");
    expect(receipt?.text).toContain("Total paid: $50.00");
    expect(receipt?.text).toContain("Test payment");
    // Paying again doesn't resend
    mail.sent = [];
    await ann.req("POST", `/api/payments/test/${co.json.orderId}`, { action: "pay" });
    await flush();
    expect(mail.sent).toHaveLength(0);

    // Ben accepts, and the director records his payment at the desk
    const ben = await Client.as("ben@example.test");
    await ben.req("POST", `/api/invites/${reg.json.inviteUrl.split("/").pop()}`, {});
    const admin = await td.req("GET", `${R}/admin`);
    const benMember = admin.json.divisions[0].entries[0].members.find((m: { name: string }) => m.name === "Ben");
    const paid = await td.req("POST", `${R}/entries/${reg.json.entryId}/admin`, { action: "markPaid", memberId: benMember.memberId });
    expect(paid.json.ok, paid.json.error).toBe(true);
    await flush();
    const benReceipt = mail.last("ben@example.test");
    expect(benReceipt?.text).toContain("Paid at the desk");
    expect(benReceipt?.text).toContain("Total paid: $45.00");
  });
});

describe("mailer setup", () => {
  it("uses the outbox in development and nothing in production without a key", () => {
    const d = openDb(":memory:");
    expect(mailerFromEnv(d, {})).toBeInstanceOf(OutboxMailer);
    expect(mailerFromEnv(d, { NODE_ENV: "production" })).toBeNull();
    expect(mailerFromEnv(d, { NODE_ENV: "production", ALLOW_TEST_EMAIL: "1" })).toBeInstanceOf(OutboxMailer);
    expect(mailerFromEnv(d, { RESEND_API_KEY: "re_x", MAIL_FROM: "Courtside <a@b.test>" })?.name).toBe("resend");
    expect(() => mailerFromEnv(d, { RESEND_API_KEY: "re_x" })).toThrow(/MAIL_FROM/);
  });

  it("escapes names in the HTML", () => {
    const m = emails.verify("a@b.test", "<script>x</script>", "https://x.test/verify/abc");
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
  });
});
