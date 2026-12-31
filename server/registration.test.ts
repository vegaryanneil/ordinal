import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { emptyTournament } from "../src/engine/tournament";
import type { BracketSignup, MyRegistration, RegistrationAdmin, RegistrationOverview, TournamentSummary } from "../src/shared/api";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";
import { StripeProvider, TestProvider, type CheckoutRequest, type PaymentProvider } from "./payments";
import { OutboxSms } from "./sms";
import { expireHolds } from "./registration";
import { STANDARD_BRACKETS } from "../src/shared/standardBrackets";
import { addDirector, createTournament, linkedPlayerId, loadTournament } from "./tournaments";

// Registration + payments, end to end over HTTP with an in-memory database.
// Payments use a recording fake so refunds can be checked.

const TID = "t-reg";
const PW = "test-password-1";

class FakeProvider implements PaymentProvider {
  name = "test" as const;
  connect = new TestProvider().connect;
  refunds: { ref: string | null; cents: number }[] = [];
  checkouts: CheckoutRequest[] = [];
  async createCheckout(req: CheckoutRequest) {
    this.checkouts.push(req);
    return { url: `/pay/test/${req.orderId}`, providerRef: `ref_${req.orderId}` };
  }
  async refund(ref: string | null, cents: number) {
    this.refunds.push({ ref, cents });
    return { ok: true as const };
  }
}

let db: DB;
let server: Server;
let base: string;
let provider: FakeProvider;
let runTick: (now?: number) => Promise<void>;
let mail: OutboxMailer;
let sms: OutboxSms;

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
  static async as(email: string) {
    const c = new Client();
    const r = await c.req("POST", "/api/auth/login", { email, password: PW });
    expect(r.status).toBe(200);
    return c;
  }
  R(path = "") {
    return `/api/tournaments/${TID}/registration${path}`;
  }
  async mine(): Promise<MyRegistration> {
    return (await this.req("GET", this.R("/mine"))).json;
  }
  /** Checks out and pays on the test provider. */
  async pay() {
    const co = await this.req("POST", this.R("/checkout"), {});
    expect(co.json.ok, co.json.error).toBe(true);
    const paid = await this.req("POST", `/api/payments/test/${co.json.orderId}`, { action: "pay" });
    expect(paid.json.ok, paid.json.error).toBe(true);
    return co.json.orderId as string;
  }
}

let td: Client, ann: Client, ben: Client, cat: Client, dan: Client;
const users = ["td", "ann", "ben", "cat", "dan", "eve"];

beforeAll(async () => {
  db = openDb(":memory:");
  createTournament(db, emptyTournament({ id: TID, name: "Reg Test", venue: "", dates: "", courts: 4 }));
  for (const u of users) {
    const user = await createUser(db, `${u}@example.test`, u[0].toUpperCase() + u.slice(1), PW);
    db.prepare("UPDATE users SET email_verified_at = 1, phone = printf('+1555%07d', rowid) WHERE id = ?").run(user.id); // signing up for events needs a confirmed email and a phone
    if (u === "td") addDirector(db, TID, user.id);
  }
  // Online payments need a club with a (test) Stripe account.
  db.exec("INSERT INTO clubs (id, slug, name, color, created_at, stripe_account_id, charges_enabled) VALUES ('club', 'test-club', 'Test Club', '#0f766e', 1, 'acct_test_club', 1); UPDATE tournaments SET club_id = 'club'");
  provider = new FakeProvider();
  mail = new OutboxMailer(db);
  sms = new OutboxSms(db);
  const made = createApp(db, { requireAccount: false, payments: provider, mail, sms });
  runTick = made.runTick;
  server = createServer(made.app);
  made.hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  [td, ann, ben, cat, dan] = await Promise.all(["td", "ann", "ben", "cat", "dan"].map((u) => Client.as(`${u}@example.test`)));
});

afterAll(() => server?.close());

let divId = "";
const fmt = { format: "se", rules: { gamesToWin: 1, pointsToWin: 11, winBy: 2 } };

beforeEach(async () => {
  // Fresh division for each test
  db.exec("DELETE FROM order_items; DELETE FROM orders; DELETE FROM entry_members; DELETE FROM entries; DELETE FROM divisions;");
  provider.refunds = [];
  await td.req("PUT", td.R("/settings"), { open: true, entryFeeCents: 1000, refundUntil: null, holdHours: 48, offerHours: 24 });
  const r = await td.req("POST", td.R("/divisions"), { name: "Mixed 3.5", teamSize: 2, feeCents: 3500, maxTeams: 2, startsAt: "Sat 9:00", format: fmt });
  expect(r.json.ok, r.json.error).toBe(true);
  divId = r.json.id;
});

describe("permissions", () => {
  it("only directors can manage registration", async () => {
    expect((await ann.req("PUT", ann.R("/settings"), { open: false })).status).toBe(403);
    expect((await ann.req("GET", ann.R("/admin"))).status).toBe(403);
    expect((await new Client().req("POST", ann.R("/register"), { divisionId: divId })).status).toBe(401);
  });

  it("refuses registrations when closed", async () => {
    await td.req("PUT", td.R("/settings"), { open: false });
    const r = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    expect(r.json.error).toMatch(/closed/);
  });
});

describe("doubles team with partner invite", () => {
  it("captain registers, partner accepts by link, both pay, team is confirmed", async () => {
    const r = await ann.req("POST", ann.R("/register"), { divisionId: divId, partnerEmail: "ben@example.test" });
    expect(r.json).toMatchObject({ ok: true, state: "active" });
    const link = r.json.inviteUrl as string;
    const token = link.split("/").pop()!;

    // Ann owes entry fee + her division share; Ben owes nothing until he accepts
    let a = await ann.mine();
    expect(a.owedCents).toBe(1000 + 3500);
    expect(a.entries[0].confirmed).toBe(false);
    expect((await ben.mine()).owedCents).toBe(0);

    // Someone else can see the invite, but only an account holding the link can accept; the captain can't accept her own
    expect((await new Client().req("GET", `/api/invites/${token}`)).json.invite).toMatchObject({ division: "Mixed 3.5", captain: "Ann" });
    expect((await ann.req("POST", `/api/invites/${token}`, {})).json.error).toMatch(/own invite/);
    expect((await ben.req("POST", `/api/invites/${token}`, {})).json.ok).toBe(true);
    // Link is single use
    expect((await cat.req("POST", `/api/invites/${token}`, {})).status).toBe(404);

    await ann.pay();
    a = await ann.mine();
    expect(a.owedCents).toBe(0);
    expect(a.entries[0].confirmed).toBe(false); // Ben hasn't paid yet
    await ben.pay();
    a = await ann.mine();
    expect(a.entries[0].confirmed).toBe(true);
    expect(a.entries[0].holdExpiresAt).toBeNull();

    const pub: RegistrationOverview = (await new Client().req("GET", ann.R())).json;
    expect(pub.divisions[0].teams).toEqual([{ names: ["Ann", "Ben"], people: [{ userId: expect.any(String) }, { userId: expect.any(String) }], ratings: [null, null], confirmed: true, needsPartner: false }]);
    expect(pub.divisions[0].spotsLeft).toBe(1);
  });

  it("can't register twice in the same division", async () => {
    await ann.req("POST", ann.R("/register"), { divisionId: divId });
    expect((await ann.req("POST", ann.R("/register"), { divisionId: divId })).status).toBe(409);
  });

  it("lists players looking for a partner", async () => {
    await cat.req("POST", cat.R("/register"), { divisionId: divId, lookingForPartner: true });
    const pub: RegistrationOverview = (await new Client().req("GET", cat.R())).json;
    expect(pub.needPartners).toEqual([{ divisionId: divId, division: "Mixed 3.5", name: "Cat", userId: expect.any(String) }]);
  });

  it("the entry fee is charged once across divisions", async () => {
    const r = await td.req("POST", td.R("/divisions"), { name: "Singles", teamSize: 1, feeCents: 2000, maxTeams: 8, startsAt: "", format: fmt });
    await ann.req("POST", ann.R("/register"), { divisionId: divId });
    await ann.req("POST", ann.R("/register"), { divisionId: r.json.id });
    const a = await ann.mine();
    expect(a.owed.map((o) => o.amountCents).sort()).toEqual([1000, 2000, 3500]);
  });
});

describe("waitlist, holds and refunds", () => {
  it("full division waitlists, withdrawal refunds and offers the spot to the waitlist", async () => {
    await td.req("PATCH", td.R(`/divisions/${divId}`), { maxTeams: 2 });
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    await ben.req("POST", ben.R("/register"), { divisionId: divId });
    const c = await cat.req("POST", cat.R("/register"), { divisionId: divId });
    expect(c.json.state).toBe("waitlisted");
    // Waitlisted players aren't charged
    expect((await cat.mine()).owedCents).toBe(0);
    expect((await cat.mine()).entries[0].waitlistPosition).toBe(1);

    await ann.pay();
    const w = await ann.req("POST", ann.R(`/entries/${a.json.entryId}/withdraw`), {});
    expect(w.json.refundedCents).toBe(5000); // division share + entry fee + service fee (no other entries)
    expect(provider.refunds.reduce((s, r) => s + r.cents, 0)).toBe(5000);

    // Cat is offered the spot: it's held for her (nobody else can take it) but she owes nothing until she claims it
    let cm = await cat.mine();
    expect(cm.entries[0].state).toBe("waitlisted");
    expect(cm.entries[0].offerExpiresAt).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(cm.owedCents).toBe(0);
    const d = (await dan.req("POST", dan.R("/register"), { divisionId: divId })).json;
    expect(d.state).toBe("waitlisted");
    expect((await dan.req("GET", dan.R())).json.divisions[0]).toMatchObject({ spotsLeft: 0, offered: 1 });

    // Only her team can claim it
    expect((await dan.req("POST", dan.R(`/entries/${c.json.entryId}/claim`), {})).status).toBe(403);
    expect((await cat.req("POST", cat.R(`/entries/${c.json.entryId}/claim`), {})).json).toMatchObject({ ok: true, state: "active" });
    cm = await cat.mine();
    expect(cm.entries[0]).toMatchObject({ state: "active", offerExpiresAt: null });
    expect(cm.owedCents).toBe(4500);
  });

  it("tells the team about the offer by email (and text, if they turned texts on)", async () => {
    db.exec("DELETE FROM email_outbox; DELETE FROM sms_outbox;");
    db.prepare("UPDATE users SET phone = '+15555550123', phone_verified_at = 1, notify_sms = 1 WHERE email = 'cat@example.test'").run();
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    await ben.req("POST", ben.R("/register"), { divisionId: divId });
    await cat.req("POST", cat.R("/register"), { divisionId: divId });
    await ann.req("POST", ann.R(`/entries/${a.json.entryId}/withdraw`), {});
    await new Promise((r) => setTimeout(r, 50)); // sent after the response
    const emails = mail.list().filter((m) => m.to_email === "cat@example.test");
    expect(emails.map((m) => m.subject)).toEqual(["A spot opened in Mixed 3.5: claim it within 24 hours"]);
    expect(emails[0].text).toContain(`/t/${TID}/register`);
    expect(sms.list().map((t) => t.body)).toEqual([expect.stringMatching(/^Ordinal: a spot opened in Mixed 3.5 at Reg Test. Claim it within 24 hours/)]);
    // Told once, not on every tick
    await runTick();
    expect(mail.list().filter((m) => m.to_email === "cat@example.test")).toHaveLength(1);
    db.prepare("UPDATE users SET phone = '+15550000003', phone_verified_at = NULL, notify_sms = 0 WHERE email = 'cat@example.test'").run();
  });

  it("an unclaimed offer lapses and passes to the next team; passing does too", async () => {
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    await ben.req("POST", ben.R("/register"), { divisionId: divId });
    const c = await cat.req("POST", cat.R("/register"), { divisionId: divId });
    const d = await dan.req("POST", dan.R("/register"), { divisionId: divId });
    await td.req("PUT", td.R("/settings"), { holdHours: 100 }); // keep Ben's hold from lapsing in this test
    await ann.req("POST", ann.R(`/entries/${a.json.entryId}/withdraw`), {});
    expect((await cat.mine()).entries[0].offerExpiresAt).not.toBeNull();
    expect((await dan.mine()).entries[0].offerExpiresAt).toBeNull();

    // Cat lets it run out: she's off the waitlist and Dan gets the offer
    await runTick(Date.now() + 25 * 3_600_000);
    const cm = await cat.mine();
    expect(cm.entries[0]).toMatchObject({ state: "withdrawn", withdrawnReason: "Didn't claim the open spot in time" });
    expect((await cat.req("POST", cat.R(`/entries/${c.json.entryId}/claim`), {})).status).toBe(400);
    expect((await dan.mine()).entries[0].offerExpiresAt).not.toBeNull();

    // Dan passes: off the waitlist, and nobody's left to offer it to, so the spot is open again
    expect((await dan.req("POST", dan.R(`/entries/${d.json.entryId}/decline`), {})).json.ok).toBe(true);
    expect((await dan.mine()).entries[0].state).toBe("withdrawn");
    expect((await td.req("GET", td.R())).json.divisions[0]).toMatchObject({ spotsLeft: 1, offered: 0 });
  });

  it("directors can give more time or the spot itself; claim time 0 skips offers", async () => {
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    await ben.req("POST", ben.R("/register"), { divisionId: divId });
    const c = await cat.req("POST", cat.R("/register"), { divisionId: divId });
    await ann.req("POST", ann.R(`/entries/${a.json.entryId}/withdraw`), {});
    const before = (await cat.mine()).entries[0].offerExpiresAt!;
    db.prepare("UPDATE entries SET offer_expires_at = ? WHERE id = ?").run(Date.now() + 60_000, c.json.entryId);
    await td.req("POST", td.R(`/entries/${c.json.entryId}/admin`), { action: "extendHold" });
    expect((await cat.mine()).entries[0].offerExpiresAt).toBeGreaterThanOrEqual(before);
    const admin: RegistrationAdmin = (await td.req("GET", td.R("/admin"))).json;
    expect(admin.divisions[0].entries.find((e) => e.id === c.json.entryId)!.offerExpiresAt).not.toBeNull();
    await td.req("POST", td.R(`/entries/${c.json.entryId}/admin`), { action: "promote" });
    expect((await cat.mine()).entries[0]).toMatchObject({ state: "active", offerExpiresAt: null });

    // With claim time 0, an open spot goes straight to the next team (the old behaviour)
    expect((await td.req("PUT", td.R("/settings"), { offerHours: 0 })).json.settings.offerHours).toBe(0);
    const d = await dan.req("POST", dan.R("/register"), { divisionId: divId });
    expect(d.json.state).toBe("waitlisted");
    await td.req("PATCH", td.R(`/divisions/${divId}`), { maxTeams: 3 });
    expect((await dan.mine()).entries[0].state).toBe("active");
    expect((await td.req("PUT", td.R("/settings"), { offerHours: 200 })).json.error).toMatch(/7 days/);
  });

  it("lowering the team limit takes back offers that no longer fit", async () => {
    await td.req("PATCH", td.R(`/divisions/${divId}`), { maxTeams: 3 });
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    await ben.req("POST", ben.R("/register"), { divisionId: divId });
    await dan.req("POST", dan.R("/register"), { divisionId: divId });
    await cat.req("POST", cat.R("/register"), { divisionId: divId });
    await ann.req("POST", ann.R(`/entries/${a.json.entryId}/withdraw`), {});
    expect((await cat.mine()).entries[0].offerExpiresAt).not.toBeNull();
    expect((await td.req("PATCH", td.R(`/divisions/${divId}`), { maxTeams: 2 })).json.ok).toBe(true);
    expect((await cat.mine()).entries[0]).toMatchObject({ state: "waitlisted", offerExpiresAt: null, waitlistPosition: 1 });
  });

  it("no refund after the refund deadline", async () => {
    await td.req("PUT", td.R("/settings"), { refundUntil: Date.now() - 1000 });
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    await ann.pay();
    const w = await ann.req("POST", ann.R(`/entries/${a.json.entryId}/withdraw`), {});
    expect(w.json.refundedCents).toBe(0);
    expect(provider.refunds).toEqual([]);
  });

  it("other players can't withdraw your entry", async () => {
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    expect((await dan.req("POST", dan.R(`/entries/${a.json.entryId}/withdraw`), {})).status).toBe(403);
  });

  it("expired holds release the spot, refund partial payments, and promote the waitlist", async () => {
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId, partnerEmail: "zed@example.test" });
    await ben.req("POST", ben.R("/register"), { divisionId: divId });
    await cat.req("POST", cat.R("/register"), { divisionId: divId });
    await ann.pay(); // Ann paid, partner never joined
    await runTick(Date.now() + 49 * 3_600_000);
    const am = await ann.mine();
    expect(am.entries.find((e) => e.id === a.json.entryId)!.state).toBe("withdrawn");
    expect(provider.refunds.reduce((s, r) => s + r.cents, 0)).toBe(5000);
    // Ben's hold also expired (he never paid). Cat is offered a spot, with time to claim it.
    const cm = await cat.mine();
    expect(cm.entries[0].state).toBe("waitlisted");
    expect(cm.entries[0].offerExpiresAt).not.toBeNull();
  });

  it("paying the same thing twice refunds the duplicate", async () => {
    await ann.req("POST", ann.R("/register"), { divisionId: divId });
    const first = await ann.req("POST", ann.R("/checkout"), {});
    // A second checkout cancels the first, but suppose the first page was still open and got paid
    const second = await ann.req("POST", ann.R("/checkout"), {});
    await ann.req("POST", `/api/payments/test/${second.json.orderId}`, { action: "pay" });
    db.prepare("UPDATE orders SET status = 'pending' WHERE id = ?").run(first.json.orderId);
    await ann.req("POST", `/api/payments/test/${first.json.orderId}`, { action: "pay" });
    expect(provider.refunds.reduce((s, r) => s + r.cents, 0)).toBe(5000);
    expect((await ann.mine()).owedCents).toBe(0);
  });

  it("a payment that lands after the entry was withdrawn is refunded", async () => {
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    const co = await ann.req("POST", ann.R("/checkout"), {});
    await ann.req("POST", ann.R(`/entries/${a.json.entryId}/withdraw`), {});
    await ann.req("POST", `/api/payments/test/${co.json.orderId}`, { action: "pay" });
    expect(provider.refunds.reduce((s, r) => s + r.cents, 0)).toBe(5000);
  });

  it("can't pay someone else's order on the test page", async () => {
    await ann.req("POST", ann.R("/register"), { divisionId: divId });
    const co = await ann.req("POST", ann.R("/checkout"), {});
    expect((await ben.req("POST", `/api/payments/test/${co.json.orderId}`, { action: "pay" })).status).toBe(404);
  });
});

describe("director tools and draw", () => {
  it("records desk payments, then draws a bracket linked to player accounts", async () => {
    await td.req("PATCH", td.R(`/divisions/${divId}`), { maxTeams: 4 });
    await td.req("PATCH", td.R(`/divisions/${divId}`), { feeCents: 0 });
    await td.req("PUT", td.R("/settings"), { entryFeeCents: 0 });
    const sunday = Date.now() + 24 * 3_600_000;
    expect((await td.req("PATCH", td.R(`/divisions/${divId}`), { callFrom: sunday })).json.ok).toBe(true);
    // Two singles-style doubles teams via invites
    const t1 = await ann.req("POST", ann.R("/register"), { divisionId: divId, partnerEmail: "ben@example.test" });
    await ben.req("POST", `/api/invites/${t1.json.inviteUrl.split("/").pop()}`, {});
    const t2 = await cat.req("POST", cat.R("/register"), { divisionId: divId, partnerEmail: "dan@example.test" });
    await dan.req("POST", `/api/invites/${t2.json.inviteUrl.split("/").pop()}`, {});

    // Free division: confirmed as soon as the team is complete
    let admin: RegistrationAdmin = (await td.req("GET", td.R("/admin"))).json;
    expect(admin.divisions[0].entries.filter((e) => e.confirmed)).toHaveLength(2);

    const draw = await td.req("POST", td.R(`/divisions/${divId}/draw`), {});
    expect(draw.json.ok, draw.json.error).toBe(true);
    expect(draw.json.teams).toBe(2);
    const t = loadTournament(db, TID)!;
    const ev = t.state.events.find((e) => e.id === draw.json.eventId)!;
    expect(ev.name).toBe("Mixed 3.5");
    // Start time carries over, so nothing goes on court until then
    expect(ev.callFrom).toBe(sunday);
    expect(Object.values(t.state.assignments).filter((a) => t.state.matches[a.matchId].eventId === ev.id)).toHaveLength(0);
    // Players can't change the schedule; the director can start it now
    expect((await ann.req("POST", `/api/tournaments/${TID}/actions`, { type: "setEventSchedule", eventId: ev.id, callFrom: null })).status).toBe(403);
    const start = await td.req("POST", `/api/tournaments/${TID}/actions`, { type: "setEventSchedule", eventId: ev.id, callFrom: null });
    expect(start.json.ok, start.json.error).toBe(true);
    expect(Object.values(start.json.state.assignments as Record<string, { matchId: string }>).some((a) => a.matchId.startsWith(ev.id))).toBe(true);
    const annId = (db.prepare("SELECT id FROM users WHERE email = 'ann@example.test'").get() as { id: string }).id;
    expect(linkedPlayerId(db, TID, annId)).toBeTruthy();

    admin = (await td.req("GET", td.R("/admin"))).json;
    expect(admin.divisions[0].status).toBe("drawn");
    expect((await td.req("POST", td.R(`/divisions/${divId}/draw`), {})).status).toBe(400);
    // Players can't withdraw themselves after the draw
    expect((await ann.req("POST", ann.R(`/entries/${t1.json.entryId}/withdraw`), {})).status).toBe(400);
  });

  it("a director can record a cash payment", async () => {
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    const admin: RegistrationAdmin = (await td.req("GET", td.R("/admin"))).json;
    const memberId = admin.divisions[0].entries.find((e) => e.id === a.json.entryId)!.members[0].memberId;
    const r = await td.req("POST", td.R(`/entries/${a.json.entryId}/admin`), { action: "markPaid", memberId });
    expect(r.json.ok, r.json.error).toBe(true);
    expect((await ann.mine()).owedCents).toBe(0);
  });

  it("needs at least 2 confirmed teams to draw", async () => {
    await ann.req("POST", ann.R("/register"), { divisionId: divId });
    expect((await td.req("POST", td.R(`/divisions/${divId}/draw`), {})).json.error).toMatch(/2 confirmed/);
  });
});

describe("stripe webhook", () => {
  it("accepts only correctly signed events", async () => {
    const stripe = new StripeProvider("sk_test_dummy", "whsec_test_secret");
    const sdb = openDb(":memory:");
    createTournament(sdb, emptyTournament({ id: TID, name: "S", venue: "", dates: "", courts: 1 }));
    const { app } = createApp(sdb, { requireAccount: false, payments: stripe });
    const s = createServer(app);
    await new Promise<void>((r) => s.listen(0, r));
    const url = `http://localhost:${(s.address() as AddressInfo).port}/api/payments/stripe/webhook`;
    const payload = JSON.stringify({
      id: "evt_1",
      object: "event",
      type: "checkout.session.completed",
      data: { object: { id: "cs_1", object: "checkout.session", metadata: { orderId: "nope" }, payment_status: "paid", payment_intent: "pi_1" } },
    });
    const bad = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=bad" }, body: payload });
    expect(bad.status).toBe(400);
    const header = stripe.stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_test_secret" });
    const good = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": header }, body: payload });
    expect(good.status).toBe(200);
    s.close();
  });
});

describe("hold job", () => {
  it("does nothing before holds expire", async () => {
    await ann.req("POST", ann.R("/register"), { divisionId: divId });
    expect(await expireHolds(db, TID, provider, Date.now())).toBe(0);
  });
});

describe("tournament list signup counts", () => {
  it("counts players per bracket and each person once in the total", async () => {
    const singles = await td.req("POST", td.R("/divisions"), { name: "Singles", teamSize: 1, feeCents: 0, maxTeams: 8, startsAt: "", format: fmt });
    // Ann + Ben as a team in doubles (Ben accepts), Cat waiting on an invite, Ann again in singles
    const r = await ann.req("POST", ann.R("/register"), { divisionId: divId, partnerEmail: "ben@example.test" });
    await ben.req("POST", `/api/invites/${(r.json.inviteUrl as string).split("/").pop()}`, {});
    await cat.req("POST", cat.R("/register"), { divisionId: divId, partnerEmail: "dan@example.test" });
    await ann.req("POST", ann.R("/register"), { divisionId: singles.json.id });

    const list = (await new Client().req("GET", "/api/tournaments")).json as { id: string; players: number; bracketSignups: BracketSignup[] }[];
    const t = list.find((x) => x.id === TID)!;
    // The list has counts only; the names come from the tournament's sign-ups
    expect(t.bracketSignups.map((b) => [b.name, b.status, b.players, b.teamCount, b.teams])).toEqual([
      [expect.any(String), "drawn", 4, 2, undefined],
      ["Mixed 3.5", "open", 3, 2, undefined],
      ["Singles", "open", 1, 1, undefined],
    ]);
    const signups = (await new Client().req("GET", `/api/tournaments/${TID}/signups`)).json.brackets as BracketSignup[];
    // An earlier test drew a bracket from Ann, Ben, Cat and Dan; it's listed first
    const drawn = signups.filter((b) => b.status === "drawn");
    expect(drawn.map((b) => b.players)).toEqual([4]);
    expect(drawn[0].teamSize).toBe(2);
    expect(drawn[0].teams!.map((x) => x.names.length)).toEqual([2, 2]);
    expect(signups.filter((b) => b.status !== "drawn")).toEqual([
      // Ann, Ben, Cat (Dan hasn't accepted, so Cat's team still needs a partner)
      {
        id: divId,
        name: "Mixed 3.5",
        status: "open",
        teamSize: 2,
        players: 3,
        teamCount: 2,
        teams: [
          { names: ["Ann", "Ben"], people: [{ userId: expect.any(String) }, { userId: expect.any(String) }], ratings: [null, null], needsPartner: false },
          { names: ["Cat"], people: [{ userId: expect.any(String) }], ratings: [null], needsPartner: true },
        ],
      },
      { id: singles.json.id, name: "Singles", status: "open", teamSize: 1, players: 1, teamCount: 1, teams: [{ names: ["Ann"], people: [{ userId: expect.any(String) }], ratings: [null], needsPartner: false }] },
    ]);
    // Everyone here is already in the drawn bracket, so nobody is counted twice
    expect(t.players).toBe(4);
  });
});

describe("tournament list dates and 'registered'", () => {
  it("marks tournaments you're registered in, and saves real dates from settings", async () => {
    const eve = await Client.as("eve@example.test");
    const listFor = async (c: Client) => ((await c.req("GET", "/api/tournaments")).json as TournamentSummary[]).find((t) => t.id === TID)!;
    expect((await listFor(eve)).entered).toBe(false);
    const r = await eve.req("POST", eve.R("/register"), { divisionId: divId, partnerEmail: "nobody@example.test" });
    expect(r.json.ok, r.json.error).toBe(true);
    expect((await listFor(eve)).entered).toBe(true);
    await eve.req("POST", eve.R(`/entries/${r.json.entryId}/withdraw`), {});
    expect((await listFor(eve)).entered).toBe(false);

    const bad = await td.req("POST", `/api/tournaments/${TID}/actions`, { type: "updateTournament", input: { startDate: "2026-12-09", endDate: "2026-12-08" } });
    expect(bad.status).toBe(400);
    const ok = await td.req("POST", `/api/tournaments/${TID}/actions`, { type: "updateTournament", input: { startDate: "2026-12-08", endDate: "2026-12-09" } });
    expect(ok.json.ok, ok.json.error).toBe(true);
    const t = ((await ann.req("GET", "/api/tournaments")).json as TournamentSummary[]).find((x) => x.id === TID)!;
    expect(t).toMatchObject({ startDate: "2026-12-08", endDate: "2026-12-09", dates: "Dec 8 – 9, 2026" });
  });
});

describe("director dashboard and exports", () => {
  it("adds up money, sign-ups and what's still owed", async () => {
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    await ben.req("POST", ben.R("/register"), { divisionId: divId });
    await cat.req("POST", cat.R("/register"), { divisionId: divId }); // waitlisted
    await ann.pay(); // 1000 entry + 3500 division
    await ben.pay();
    await ann.req("POST", ann.R(`/entries/${a.json.entryId}/withdraw`), {}); // refunds Ann's 4500

    const r = await td.req("GET", td.R("/dashboard"));
    expect(r.json.ok, r.json.error).toBe(true);
    const d = r.json.dashboard;
    expect(d.money).toMatchObject({ grossCents: 9000, refundedCents: 4500, netCents: 4500, onlineCents: 4500, deskCents: 0, feesCents: 500 });
    // Ben holds a spot; Cat has been offered Ann's (still waitlisted until she claims it)
    expect(d.registrations).toMatchObject({ teams: 1, waitlisted: 1, withdrawn: 1, spots: 2, players: 1 });
    expect(d.signups).toHaveLength(3);
    expect(d.payments.reduce((s: number, p: { cents: number }) => s + p.cents, 0)).toBe(9000);
    expect(d.refunds.reduce((s: number, p: { cents: number }) => s + p.cents, 0)).toBe(4500);
    expect(d.payout).toMatchObject({ club: { name: "Test Club" }, toClubCents: 4500 });
    expect(d.divisions[0]).toMatchObject({ name: "Mixed 3.5", maxTeams: 2 });

    // Cat claims the open spot: she now owes her share
    await cat.req("POST", cat.R(`/entries/${(await cat.mine()).entries[0].id}/claim`), {});
    expect((await td.req("GET", td.R("/dashboard"))).json.dashboard.money.outstandingCents).toBe(4500);
  });

  it("exports registrations and payments as CSV, staff only", async () => {
    await ann.req("POST", ann.R("/register"), { divisionId: divId, partnerEmail: "zed@example.test" });
    await ann.pay();
    db.prepare("UPDATE users SET name = '=HYPERLINK(\"x\")' WHERE email = 'ben@example.test'").run();
    await ben.req("POST", ben.R("/register"), { divisionId: divId });

    const res = await fetch(base + td.R("/export/registrations.csv"), { headers: { cookie: td.cookie } });
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="${TID}-registrations.csv"`);
    const csv = await res.text();
    const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Division,Team,State,Confirmed,Role,Name,Email,Phone,Player status,Paid,Division fee paid,Registered,Withdrawn reason");
    expect(lines).toHaveLength(5); // Ann + invited partner, Ben + open partner spot
    expect(lines[1]).toMatch(/^Mixed 3.5,Team 1,active,no,captain,Ann,ann@example.test,\(555\) \d{3}-\d{4},accepted,yes,35.00,/);
    expect(lines[2]).toContain("partner,,zed@example.test,,invited"); // invited, not signed up: no phone
    // Spreadsheet formulas in names are defused
    expect(lines[3]).toContain(`"'=HYPERLINK(""x"")"`);

    const pay = await (await fetch(base + td.R("/export/payments.csv"), { headers: { cookie: td.cookie } })).text();
    const rows = pay.trim().split("\r\n");
    expect(rows).toHaveLength(4); // header + entry fee + division fee + service fee
    expect(rows.slice(1).map((l) => l.split(",")[5]).sort()).toEqual(["10.00", "35.00", "5.00"]);
    expect(rows[3]).toMatch(/,Ordinal service fee,5.00,.*,Ordinal$/);
    expect(rows[1]).toContain(",Test,paid,");

    expect((await ann.req("GET", ann.R("/export/payments.csv"))).status).toBe(403);
    expect((await ann.req("GET", ann.R("/dashboard"))).status).toBe(403);
    expect((await td.req("GET", td.R("/export/secrets.csv"))).status).toBe(404);
    db.prepare("UPDATE users SET name = 'Ben' WHERE email = 'ben@example.test'").run();
  });
});

describe("eligibility", () => {
  const setUser = (email: string, cols: { dupr_doubles?: number | null; birth_date?: string | null }) => {
    for (const [k, v] of Object.entries(cols)) db.prepare(`UPDATE users SET ${k} = ? WHERE email = ?`).run(v ?? null, email);
  };
  afterAll(() => db.exec("UPDATE users SET dupr_doubles = NULL, birth_date = NULL"));

  it("checks skill limits at registration and the team cap when the partner accepts", async () => {
    const patch = await td.req("PATCH", td.R(`/divisions/${divId}`), { eligibility: { skill: { source: "either", max: 3.5, teamMax: 6.75 } } });
    expect(patch.json.ok, patch.json.error).toBe(true);
    expect((await ann.req("GET", ann.R())).json.divisions[0].eligibility).toMatchObject({ skill: { max: 3.5, teamMax: 6.75 } });

    // Unrated players aren't allowed unless the director says so
    expect((await ann.req("POST", ann.R("/register"), { divisionId: divId })).json.error).toMatch(/needs an ORS or DUPR rating/);
    setUser("ann@example.test", { dupr_doubles: 3.9 });
    expect((await ann.req("POST", ann.R("/register"), { divisionId: divId })).json.error).toBe("Your rating 3.9 is above this division's limit of 3.5.");
    setUser("ann@example.test", { dupr_doubles: 3.5 });
    const r = await ann.req("POST", ann.R("/register"), { divisionId: divId, partnerEmail: "ben@example.test" });
    expect(r.json.ok, r.json.error).toBe(true);

    // Ben fits on his own, but together they're over the team cap
    setUser("ben@example.test", { dupr_doubles: 3.5 });
    const token = (r.json.inviteUrl as string).split("/").pop();
    const acc = await ben.req("POST", `/api/invites/${token}`, {});
    expect(acc.status).toBe(403);
    expect(acc.json.error).toBe("Your team's combined rating 7.0 is above this division's limit of 6.75.");
    setUser("ben@example.test", { dupr_doubles: 3.2 });
    expect((await ben.req("POST", `/api/invites/${token}`, {})).json.ok).toBe(true);

    // Tighter limits later: the team stays, flagged for the director
    await td.req("PATCH", td.R(`/divisions/${divId}`), { eligibility: { skill: { source: "dupr", max: 3.25 } } });
    const admin: RegistrationAdmin = (await td.req("GET", td.R("/admin"))).json;
    const flags = admin.divisions[0].entries[0].members.map((m) => m.ineligible ?? null);
    expect(flags).toEqual(["Ann's DUPR 3.5 is above this division's limit of 3.25.", null]);
    // Bad rules are refused
    expect((await td.req("PATCH", td.R(`/divisions/${divId}`), { eligibility: { skill: { min: 5, max: 4 } } })).json.error).toMatch(/minimum rating is above/);
    // Removing the rules
    await td.req("PATCH", td.R(`/divisions/${divId}`), { eligibility: null });
    expect((await ann.req("GET", ann.R())).json.divisions[0].eligibility).toBeNull();
  });

  it("checks age limits against the date of birth on the account", async () => {
    await td.req("PATCH", td.R(`/divisions/${divId}`), { eligibility: { age: { min: 50 } } });
    expect((await cat.req("POST", cat.R("/register"), { divisionId: divId })).json.error).toMatch(/Add your date of birth/);
    expect((await cat.req("PUT", "/api/ratings/me/birth-date", { birthDate: "not a date" })).json.error).toMatch(/date of birth/);
    // Under 13: nothing is kept, and the profile goes private.
    const child = await cat.req("PUT", "/api/ratings/me/birth-date", { birthDate: `${new Date().getUTCFullYear() - 10}-01-01` });
    expect(child.status).toBe(400);
    expect(child.json.error).toMatch(/13 and up/);
    expect(db.prepare("SELECT birth_date, profile_public FROM users WHERE profile_public = 0").all()).toEqual([{ birth_date: null, profile_public: 0 }]);
    db.exec("UPDATE users SET profile_public = 1");
    const young = await cat.req("PUT", "/api/ratings/me/birth-date", { birthDate: "1990-05-01" });
    expect(young.json.birthDate).toBe("1990-05-01");
    expect((await cat.req("POST", cat.R("/register"), { divisionId: divId })).json.error).toBe("You must be at least 50 to play this division.");
    await cat.req("PUT", "/api/ratings/me/birth-date", { birthDate: "1960-05-01" });
    expect((await cat.req("POST", cat.R("/register"), { divisionId: divId })).json.ok).toBe(true);
    await td.req("PATCH", td.R(`/divisions/${divId}`), { eligibility: null });
  });
});

describe("standard brackets", () => {
  it("adds every standard bracket once, in order, and only the missing ones", async () => {
    const r = await td.req("POST", td.R("/divisions/standard"), {});
    expect(r.json).toMatchObject({ ok: true, added: STANDARD_BRACKETS.length });
    const names = ((await new Client().req("GET", td.R())).json as RegistrationOverview).divisions.map((d) => d.name);
    expect(names).toEqual(["Mixed 3.5", ...STANDARD_BRACKETS.map((b) => b.name)]);
    expect((await td.req("POST", td.R("/divisions/standard"), {})).json.added).toBe(0);
  });

  it("adds a chosen subset by key", async () => {
    const r = await td.req("POST", td.R("/divisions/standard"), { keys: ["md-3.5-open", "ws-4.0-50"] });
    expect(r.json.added).toBe(2);
    const names = ((await new Client().req("GET", td.R())).json as RegistrationOverview).divisions.map((d) => d.name);
    expect(names).toEqual(["Mixed 3.5", "Men's Doubles 3.5", "Women's Singles 4.0 50+"]);
  });

  it("removes empty brackets and keeps ones with players", async () => {
    await td.req("POST", td.R("/divisions/standard"), { keys: ["md-3.5-open", "md-4.0-open"] });
    await ann.req("POST", ann.R("/register"), { divisionId: divId });
    const admin: RegistrationAdmin = (await td.req("GET", td.R("/admin"))).json;
    const ids = admin.divisions.map((d) => d.id);
    expect((await ann.req("POST", ann.R("/divisions/remove"), { ids })).status).toBe(403);
    const r = await td.req("POST", td.R("/divisions/remove"), { ids });
    expect(r.json.removed).toBe(2);
    expect(r.json.kept).toEqual([{ name: "Mixed 3.5", reason: expect.any(String) }]);
    const left = ((await new Client().req("GET", td.R())).json as RegistrationOverview).divisions.map((d) => d.name);
    expect(left).toEqual(["Mixed 3.5"]);
  });
});

describe("start times for many brackets", () => {
  const at = Date.parse("2027-03-06T15:00:00Z");
  const times = async () => ((await td.req("GET", td.R("/admin"))).json as RegistrationAdmin).divisions.map((d) => d.callFrom);

  it("sets and clears drawn and undrawn brackets together", async () => {
    await td.req("POST", td.R("/divisions/standard"), { keys: ["md-3.5-open", "md-4.0-open"] });
    const made = await td.req("POST", `/api/tournaments/${TID}/actions`, {
      type: "createEvent",
      input: { name: "Drawn", startsAt: "", format: "se", rules: fmt.rules, playoffRules: fmt.rules, pools: 1, advancePerPool: 1, thirdPlace: false, gfReset: false, doubleRoundRobin: false, teams: [["A"], ["B"]] },
    });
    expect(made.json.ok, made.json.error).toBe(true);
    const event = () => loadTournament(db, TID)!.state.events.at(-1)!;
    const divisionIds = ((await td.req("GET", td.R("/admin"))).json as RegistrationAdmin).divisions.map((d) => d.id);
    const body = { divisionIds, eventIds: [event().id], callFrom: at };

    expect((await ann.req("POST", ann.R("/start-times"), body)).status).toBe(403);
    expect((await td.req("POST", td.R("/start-times"), body)).json.ok).toBe(true);
    expect(await times()).toEqual(divisionIds.map(() => at));
    expect(event().callFrom).toBe(at);

    await td.req("POST", td.R("/start-times"), { ...body, callFrom: null });
    expect(await times()).toEqual(divisionIds.map(() => null));
    expect(event().callFrom ?? null).toBeNull();
  });

  it("changes nothing when one bracket doesn't exist", async () => {
    const divisionIds = ((await td.req("GET", td.R("/admin"))).json as RegistrationAdmin).divisions.map((d) => d.id);
    expect((await td.req("POST", td.R("/start-times"), { divisionIds, eventIds: ["nope"], callFrom: at })).status).toBe(404);
    expect((await td.req("POST", td.R("/start-times"), { divisionIds: [...divisionIds, "nope"], callFrom: at })).status).toBe(404);
    expect((await td.req("POST", td.R("/start-times"), { callFrom: at })).status).toBe(400);
    expect(await times()).toEqual(divisionIds.map(() => null));
  });
});

describe("auto-seeding", () => {
  afterAll(() => db.exec("UPDATE users SET dupr_singles = NULL, dupr_doubles = NULL"));
  const dupr = (email: string, singles: number | null, doubles: number | null = null) =>
    db.prepare("UPDATE users SET dupr_singles = ?, dupr_doubles = ? WHERE email = ?").run(singles, doubles, email);
  const seedNames = async (id: string) => {
    const admin: RegistrationAdmin = (await td.req("GET", td.R("/admin"))).json;
    const d = admin.divisions.find((x) => x.id === id)!;
    return d.entries.filter((e) => e.state === "active").map((e) => e.members.map((m) => m.name).join("/"));
  };

  it("seeds singles by DUPR, highest first, with unrated players last", async () => {
    const s = await td.req("POST", td.R("/divisions"), { name: "Singles", teamSize: 1, feeCents: 0, maxTeams: 8, startsAt: "", format: fmt });
    for (const c of [ann, ben, cat, dan]) expect((await c.req("POST", c.R("/register"), { divisionId: s.json.id })).json.ok).toBe(true);
    dupr("ann@example.test", 3.2);
    dupr("ben@example.test", 4.1);
    dupr("cat@example.test", 3.75);
    dupr("dan@example.test", null);

    const out = await td.req("POST", td.R(`/divisions/${s.json.id}/seeds/auto`), { source: "dupr" });
    expect(out.json).toMatchObject({ ok: true, seeded: 4, unrated: 1 });
    expect(await seedNames(s.json.id)).toEqual(["Ben", "Cat", "Ann", "Dan"]);
    // The director view carries DUPR so the page can show team totals
    const admin: RegistrationAdmin = (await td.req("GET", td.R("/admin"))).json;
    expect(admin.divisions.find((x) => x.id === s.json.id)!.entries[0].members[0].dupr).toBe(4.1);
  });

  it("totals both partners in doubles and puts teams still missing a partner last", async () => {
    await td.req("PATCH", td.R(`/divisions/${divId}`), { maxTeams: 8 });
    const ab = await ann.req("POST", ann.R("/register"), { divisionId: divId, partnerEmail: "ben@example.test" });
    await ben.req("POST", `/api/invites/${(ab.json.inviteUrl as string).split("/").pop()}`, {});
    const cd = await cat.req("POST", cat.R("/register"), { divisionId: divId, partnerEmail: "dan@example.test" });
    await dan.req("POST", `/api/invites/${(cd.json.inviteUrl as string).split("/").pop()}`, {});
    expect((await td.req("POST", td.R("/register"), { divisionId: divId })).json.ok).toBe(true); // no partner yet
    dupr("ann@example.test", null, 3.0);
    dupr("ben@example.test", null, 3.4); // 6.4
    dupr("cat@example.test", null, 3.5);
    dupr("dan@example.test", null, 3.25); // 6.75
    dupr("td@example.test", null, 5.0);

    const out = await td.req("POST", td.R(`/divisions/${divId}/seeds/auto`), { source: "either" });
    expect(out.json).toMatchObject({ ok: true, seeded: 3, unrated: 1 });
    const order = await seedNames(divId);
    expect(order.slice(0, 2)).toEqual(["Cat/Dan", "Ann/Ben"]);
    expect(order[2]).toMatch(/^td/i);
  });

  it("needs a known rating source and staff access", async () => {
    expect((await td.req("POST", td.R(`/divisions/${divId}/seeds/auto`), { source: "utr" })).json.error).toBe("Choose ORS, DUPR or either.");
    expect((await ann.req("POST", ann.R(`/divisions/${divId}/seeds/auto`), { source: "dupr" })).status).toBe(403);
  });
});

describe("moneyball divisions", () => {
  const prizeOf = async () => ((await ann.req("GET", ann.R())).json as RegistrationOverview).divisions.find((d) => d.id === divId)!.prize;

  it("builds a prize pool from division fees paid and locks it on the bracket", async () => {
    // Bad settings are refused; good ones stick
    expect((await td.req("PATCH", td.R(`/divisions/${divId}`), { prize: { poolPercent: 80, splits: [50, 30] } })).json.error).toMatch(/add up to 100/);
    expect((await ann.req("PATCH", ann.R(`/divisions/${divId}`), { prize: { poolPercent: 80, splits: [60, 40] } })).status).toBe(403);
    expect((await td.req("PATCH", td.R(`/divisions/${divId}`), { prize: { poolPercent: 80, splits: [60, 40] } })).json.ok).toBe(true);
    // $35/player × 2 players × 2 teams × 80%
    expect(await prizeOf()).toEqual({ poolPercent: 80, splits: [60, 40], poolCents: 0, fullPoolCents: 11_200, payouts: [0, 0] });

    // The pool grows with division fees paid (the $10 entry fee isn't part of it)
    const t1 = await ann.req("POST", ann.R("/register"), { divisionId: divId, partnerEmail: "ben@example.test" });
    await ben.req("POST", `/api/invites/${t1.json.inviteUrl.split("/").pop()}`, {});
    await ann.pay();
    await ben.pay();
    expect(await prizeOf()).toMatchObject({ poolCents: 5_600, payouts: [3_360, 2_240] });
    const t2 = await cat.req("POST", cat.R("/register"), { divisionId: divId, partnerEmail: "dan@example.test" });
    await dan.req("POST", `/api/invites/${t2.json.inviteUrl.split("/").pop()}`, {});
    await cat.pay();
    await dan.pay();
    expect(await prizeOf()).toMatchObject({ poolCents: 11_200, payouts: [6_720, 4_480] });

    // Drawing locks the pool onto the bracket
    const draw = await td.req("POST", td.R(`/divisions/${divId}/draw`), {});
    expect(draw.json.ok, draw.json.error).toBe(true);
    const ev = loadTournament(db, TID)!.state.events.find((e) => e.id === draw.json.eventId)!;
    expect(ev.prize).toEqual({ currency: "usd", poolCents: 11_200, payouts: [6_720, 4_480] });
    expect((await td.req("PATCH", td.R(`/divisions/${divId}`), { prize: null })).status).toBe(400);
  });

  it("can be turned off, and divisions without it have no prize", async () => {
    expect(await prizeOf()).toBeNull();
    await td.req("PATCH", td.R(`/divisions/${divId}`), { prize: { poolPercent: 100, splits: [100] } });
    expect(await prizeOf()).toMatchObject({ splits: [100] });
    await td.req("PATCH", td.R(`/divisions/${divId}`), { prize: null });
    expect(await prizeOf()).toBeNull();
  });
});

describe("who can sign up", () => {
  it("needs a confirmed email when the site sends email", async () => {
    const u = await createUser(db, "fresh@example.test", "Fresh", PW);
    const fresh = await Client.as("fresh@example.test");
    const r = await fresh.req("POST", fresh.R("/register"), { divisionId: divId });
    expect(r.status).toBe(403);
    expect(r.json.error).toMatch(/Confirm your email/);
    // Nor join a team by invite link
    const out = await ann.req("POST", ann.R("/register"), { divisionId: divId, partnerEmail: "fresh@example.test" });
    const token = (out.json.inviteUrl as string).split("/").pop();
    expect((await fresh.req("POST", `/api/invites/${token}`, {})).json.error).toMatch(/Confirm your email/);
    db.prepare("UPDATE users SET email_verified_at = 1, phone = printf('+1555%07d', rowid) WHERE id = ?").run(u.id);
    expect((await fresh.req("POST", `/api/invites/${token}`, {})).json.ok).toBe(true);
  });

  it("gender never blocks a registration, in any division", async () => {
    const add = async (name: string) => (await td.req("POST", td.R("/divisions"), { name, teamSize: 1, feeCents: 0, maxTeams: 8, startsAt: "", format: fmt, eligibility: { gender: name.startsWith("Women") ? "women" : name.startsWith("Men") ? "men" : "mixed" } })).json.id as string;
    const [men, women, mixed] = [await add("Men's Singles"), await add("Women's Singles"), await add("Mixed Singles")];
    expect((await ann.req("PUT", "/api/ratings/me/gender", { gender: "female" })).json.gender).toBe("female");
    expect((await ben.req("PUT", "/api/ratings/me/gender", { gender: "male" })).json.gender).toBe("male");
    expect((await cat.req("PUT", "/api/ratings/me/gender", { gender: null })).json.gender).toBeNull();
    expect((await dan.req("PUT", "/api/ratings/me/gender", { gender: "other" })).json.error).toMatch(/male, female or prefer not to say/);

    const reg = (c: Client, divisionId: string) => c.req("POST", c.R("/register"), { divisionId });
    expect((await reg(ann, men)).json.ok).toBe(true);
    expect((await reg(ann, women)).json.ok).toBe(true);
    expect((await reg(ann, mixed)).json.ok).toBe(true);
    expect((await reg(ben, women)).json.ok).toBe(true);
    expect((await reg(ben, men)).json.ok).toBe(true);
    expect((await reg(cat, men)).json.ok).toBe(true);
    expect((await reg(cat, women)).json.ok).toBe(true);
    await Promise.all([ann, ben].map((c) => c.req("PUT", "/api/ratings/me/gender", { gender: null })));
  });
});

describe("privacy: who sees phone, gender and date of birth", () => {
  it("directors see phones only for players signed up for their tournament; nobody else sees them", async () => {
    // Every account gets its own made-up number, plus gender and date of birth.
    db.prepare("UPDATE users SET phone = printf('+1555987%04d', rowid), phone_verified_at = 1, gender = 'female', birth_date = '1971-04-05'").run();
    const td0 = await Client.as("td@example.test");
    await td0.req("PUT", td0.R("/settings"), { open: true, entryFeeCents: 0, refundUntil: null, holdHours: 48, offerHours: 24 });
    const div = await td0.req("POST", td0.R("/divisions"), { name: "Privacy Singles", teamSize: 1, feeCents: 0, maxTeams: 8, startsAt: "", format: fmt });
    expect(div.status, div.json?.error).toBe(200);
    const divisionId = div.json.id as string;
    for (const email of ["ann@example.test", "ben@example.test"]) {
      const c = await Client.as(email);
      expect((await c.req("POST", c.R("/register"), { divisionId })).status).toBe(200);
    }
    // Dan signs up and withdraws: no longer signed up.
    const dan = await Client.as("dan@example.test");
    const d1 = await dan.req("POST", dan.R("/register"), { divisionId });
    await dan.req("POST", dan.R(`/entries/${d1.json.entryId}/withdraw`), {});
    const all = db.prepare("SELECT id, phone FROM users").all() as { id: string; phone: string }[];
    const shown = (p: string) => `(555) 987-${p.slice(-4)}`;
    const signedUp = new Set(
      (
        db
          .prepare(
            `SELECT DISTINCT m.user_id AS id FROM entry_members m JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
             WHERE d.tournament_id = ? AND m.user_id IS NOT NULL AND m.status = 'accepted' AND e.state != 'withdrawn'`,
          )
          .all(TID) as { id: string }[]
      ).map((r) => r.id),
    );
    expect(signedUp.size).toBeGreaterThan(1);
    expect(all.length).toBeGreaterThan(signedUp.size); // some accounts aren't signed up (or withdrew)

    const td = await Client.as("td@example.test");
    const ann = await Client.as("ann@example.test");
    const annId = all.find((u) => (db.prepare("SELECT email FROM users WHERE id = ?").get(u.id) as { email: string }).email === "ann@example.test")!.id;
    const get = async (c: Client | null, path: string) => (await fetch(base + path, { headers: c?.cookie ? { cookie: c.cookie } : {} })).text();
    const noPersonal = (label: string, text: string) => {
      // (A division's own "gender" rule, like "mixed", is public; a player's gender is "male" or "female".)
      for (const secret of ["(555) 987-", "+1555987", "1971-04-05", '"female"', '"birthDate"'])
        expect(text.includes(secret), `${label} shows ${secret}`).toBe(false);
    };

    // The director: phones for signed-up players, and nobody else's.
    for (const [label, text] of [
      ["director registrations", await get(td, td.R("/admin"))],
      ["registrations.csv", await get(td, td.R("/export/registrations.csv"))],
    ] as const) {
      for (const u of all) expect(text.includes(shown(u.phone)), `${label}: phone of ${signedUp.has(u.id) ? "signed-up" : "other"} account`).toBe(signedUp.has(u.id));
      for (const secret of ["1971-04-05", '"female"', '"birthDate"']) expect(text.includes(secret), `${label} shows ${secret}`).toBe(false);
    }
    noPersonal("director dashboard", await get(td, td.R("/dashboard")));
    noPersonal("payments.csv", await get(td, td.R("/export/payments.csv")));
    // Players, guests and the public: no phones at all.
    noPersonal("registration page", await get(ann, ann.R("")));
    noPersonal("my registrations", await get(ann, ann.R("/mine")));
    noPersonal("tournament", await get(ann, `/api/tournaments/${TID}`));
    noPersonal("profile", await get(null, `/api/profiles/${annId}`));
    expect((await ann.req("GET", ann.R("/admin"))).status).toBe(403);

    // Each player still sees their own details, and no copy is kept by the browser.
    const me = await fetch(base + "/api/ratings/me", { headers: { cookie: ann.cookie } });
    expect(me.headers.get("cache-control")).toBe("private, no-store");
    expect(await me.json()).toMatchObject({ gender: "female", birthDate: "1971-04-05", phone: expect.stringMatching(/^\(555\) 987-/) });
  });
});
