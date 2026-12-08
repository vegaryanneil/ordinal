import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { emptyTournament } from "../src/engine/tournament";
import type { BracketSignup, MyRegistration, RegistrationAdmin, RegistrationOverview, TournamentSummary } from "../src/shared/api";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { StripeProvider, type CheckoutRequest, type PaymentProvider } from "./payments";
import { expireHolds } from "./registration";
import { addDirector, createTournament, linkedPlayerId, loadTournament } from "./tournaments";

// Registration + payments, end to end over HTTP with an in-memory database.
// Payments use a recording fake so refunds can be checked.

const TID = "t-reg";
const PW = "test-password-1";

class FakeProvider implements PaymentProvider {
  name = "test" as const;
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
    if (u === "td") addDirector(db, TID, user.id);
  }
  provider = new FakeProvider();
  const made = createApp(db, { payments: provider });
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
  await td.req("PUT", td.R("/settings"), { open: true, entryFeeCents: 1000, refundUntil: null, holdHours: 48 });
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
    expect(pub.divisions[0].teams).toEqual([{ names: ["Ann", "Ben"], ratings: [null, null], confirmed: true, needsPartner: false }]);
    expect(pub.divisions[0].spotsLeft).toBe(1);
  });

  it("can't register twice in the same division", async () => {
    await ann.req("POST", ann.R("/register"), { divisionId: divId });
    expect((await ann.req("POST", ann.R("/register"), { divisionId: divId })).status).toBe(409);
  });

  it("lists players looking for a partner", async () => {
    await cat.req("POST", cat.R("/register"), { divisionId: divId, lookingForPartner: true });
    const pub: RegistrationOverview = (await new Client().req("GET", cat.R())).json;
    expect(pub.needPartners).toEqual([{ divisionId: divId, division: "Mixed 3.5", name: "Cat" }]);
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
  it("full division waitlists, withdrawal refunds and promotes the waitlist", async () => {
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
    expect(w.json.refundedCents).toBe(4500); // division share + entry fee (no other entries)
    expect(provider.refunds.reduce((s, r) => s + r.cents, 0)).toBe(4500);

    const cm = await cat.mine();
    expect(cm.entries[0].state).toBe("active");
    expect(cm.owedCents).toBe(4500);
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
    expect(provider.refunds.reduce((s, r) => s + r.cents, 0)).toBe(4500);
    // Ben's hold also expired (he never paid) — Cat got a spot, then hers expired too only if old. She's active now with a fresh hold.
    const cm = await cat.mine();
    expect(cm.entries[0].state).toBe("active");
  });

  it("paying the same thing twice refunds the duplicate", async () => {
    await ann.req("POST", ann.R("/register"), { divisionId: divId });
    const first = await ann.req("POST", ann.R("/checkout"), {});
    // A second checkout cancels the first, but suppose the first page was still open and got paid
    const second = await ann.req("POST", ann.R("/checkout"), {});
    await ann.req("POST", `/api/payments/test/${second.json.orderId}`, { action: "pay" });
    db.prepare("UPDATE orders SET status = 'pending' WHERE id = ?").run(first.json.orderId);
    await ann.req("POST", `/api/payments/test/${first.json.orderId}`, { action: "pay" });
    expect(provider.refunds.reduce((s, r) => s + r.cents, 0)).toBe(4500);
    expect((await ann.mine()).owedCents).toBe(0);
  });

  it("a payment that lands after the entry was withdrawn is refunded", async () => {
    const a = await ann.req("POST", ann.R("/register"), { divisionId: divId });
    const co = await ann.req("POST", ann.R("/checkout"), {});
    await ann.req("POST", ann.R(`/entries/${a.json.entryId}/withdraw`), {});
    await ann.req("POST", `/api/payments/test/${co.json.orderId}`, { action: "pay" });
    expect(provider.refunds.reduce((s, r) => s + r.cents, 0)).toBe(4500);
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
    const { app } = createApp(sdb, { payments: stripe });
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
    // An earlier test drew a bracket from Ann, Ben, Cat and Dan; it's listed first
    const drawn = t.bracketSignups.filter((b) => b.status === "drawn");
    expect(drawn.map((b) => b.players)).toEqual([4]);
    expect(drawn[0].teamSize).toBe(2);
    expect(drawn[0].teams.map((x) => x.names.length)).toEqual([2, 2]);
    expect(t.bracketSignups.filter((b) => b.status !== "drawn")).toEqual([
      // Ann, Ben, Cat (Dan hasn't accepted, so Cat's team still needs a partner)
      {
        id: divId,
        name: "Mixed 3.5",
        status: "open",
        teamSize: 2,
        players: 3,
        teams: [
          { names: ["Ann", "Ben"], ratings: [null, null], needsPartner: false },
          { names: ["Cat"], ratings: [null], needsPartner: true },
        ],
      },
      { id: singles.json.id, name: "Singles", status: "open", teamSize: 1, players: 1, teams: [{ names: ["Ann"], ratings: [null], needsPartner: false }] },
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
