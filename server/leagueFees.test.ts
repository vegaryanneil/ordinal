import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LeagueDetail } from "../src/shared/league";
import { deletionBlockers } from "./accountDeletion";
import { createApp } from "./app";
import { createUser } from "./auth";
import { createClub } from "./clubs";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";
import { TestProvider, type CheckoutRequest, type RefundOptions } from "./payments";
import { markOrderPaid } from "./registration";

// League fees over HTTP: a club sets a season fee, players pay by card or pay the
// organizer, and refunds go back the way the money came.

const PW = "test-password-1";
class RecordingProvider extends TestProvider {
  checkouts: CheckoutRequest[] = [];
  refunds: { ref: string | null; cents: number; opts?: RefundOptions }[] = [];
  fail = false;
  async createCheckout(req: CheckoutRequest) {
    this.checkouts.push(req);
    return super.createCheckout(req);
  }
  async refund(ref: string | null, cents: number, opts?: RefundOptions): Promise<{ ok: true } | { ok: false; error: string }> {
    await new Promise((r) => setTimeout(r, 10));
    if (this.fail) return { ok: false, error: "Card network is down." };
    this.refunds.push({ ref, cents, opts });
    return { ok: true };
  }
}
const provider = new RecordingProvider();
let server: Server;
let base: string;
let db: DB;
const ids: Record<string, string> = {};
const c: Record<string, (method: string, path: string, body?: unknown) => Promise<any>> = {};

beforeAll(async () => {
  db = openDb(":memory:");
  const made = createApp(db, { mail: new OutboxMailer(db), payments: provider, platformFeeCents: 500 });
  server = createServer(made.app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  for (const n of ["org", "ann", "ben", "cat", "dan"]) {
    ids[n] = (await createUser(db, `${n}@example.test`, n, PW)).id;
    db.prepare("UPDATE users SET email_verified_at = 1 WHERE id = ?").run(ids[n]);
    let cookie = "";
    c[n] = async (method, path, body = method === "GET" ? undefined : {}) => {
      const res = await fetch(base + path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      return res.json();
    };
    expect((await c[n]("POST", "/api/auth/login", { email: `${n}@example.test`, password: PW })).ok).toBe(true);
  }
  createClub(db, ids.org, { name: "River Club", color: "#0f766e" });
});
afterAll(() => server.close());

const input = { name: "Paid League", venue: "Rec Center", city: "Austin", state: "TX", days: [2], time: "6:30", period: "PM", startsOn: "2099-01-06", weeks: 2, courts: 1, roundsPerNight: 3, gamesTo: 11, maxPlayers: 8, club: "river-club" };
let LID = "";
let CODE = "";
const L = (p = "") => `/api/leagues/${LID}${p}`;
const get = async (who = "org"): Promise<LeagueDetail> => (await c[who]("GET", L())).league;
const join = (who: string) => c[who]("POST", `/api/leagues/invite/${CODE}/join`);
const settle = (who: string, action: string, by = "org") => c[by]("POST", L(`/players/${ids[who]}/fee`), { action });
const checkout = async (who: string) => {
  const r = await c[who]("POST", L("/checkout"));
  expect(r.ok, r.error).toBe(true);
  return r.orderId as string;
};
const payTest = (who: string, order: string) => c[who]("POST", `/api/payments/test/${order}`, { action: "pay" });

describe("league fees", () => {
  it("are free unless a sensible price is set", async () => {
    for (const feeCents of [50, -100, 100_001, 10.5, "4000"]) expect((await c.org("POST", "/api/leagues", { ...input, feeCents })).error).toMatch(/season fee must be/);
    LID = (await c.org("POST", "/api/leagues", input)).id;
    CODE = (await get()).inviteCode!;
    await join("ann");
    expect(await get("ann")).toMatchObject({ feeCents: 0, fee: { mine: null }, fees: null });
    expect((await c.ann("POST", L("/checkout"))).error).toMatch(/nothing to pay/);
  });

  it("only organizers set the price or settle a fee, and players don't see who paid", async () => {
    expect((await c.ann("PATCH", L(), { feeCents: 0 })).error).toMatch(/organizers/);
    expect((await c.org("PATCH", L(), { feeCents: 4000 })).ok).toBe(true);
    expect((await c.ann("GET", `/api/leagues/invite/${CODE}`)).invite.feeCents).toBe(4000);
    expect((await get("ann")).fees).toBeNull();
    expect((await get("ann")).fee.mine).toBe("due");
    expect((await settle("ann", "markPaid", "ann")).error).toMatch(/organizers/);
    expect((await c.ben("POST", L("/checkout"))).ok).toBe(false); // not in the league
  });

  it("card payments wait for the club's payouts, then go to the club with Ordinal's fee on top", async () => {
    expect((await get("ann")).fee.online).toBe("setup");
    expect((await c.ann("POST", L("/checkout"))).error).toMatch(/hasn't finished setting up/);
    await c.org("POST", "/api/clubs/river-club/payouts/onboard");
    await c.org("POST", "/api/payments/test/connect/river-club");
    const order = await checkout("ann");
    expect(provider.checkouts.at(-1)).toMatchObject({ lineItems: [{ amountCents: 4000 }, { name: "Ordinal service fee", amountCents: 500 }], club: { serviceFeeCents: 500 } });
    expect(provider.checkouts.at(-1)!.successUrl).toContain(`/leagues/${LID}?paid=`);
    expect((await c.ann("GET", `/api/payments/test/${order}`)).order.returnTo).toBe(`/leagues/${LID}`);
    expect((await c.ben("GET", `/api/payments/test/${order}`)).ok).toBe(false); // someone else's order
    expect((await payTest("ann", order)).ok).toBe(true);
    expect((await get("ann")).fee.mine).toBe("paid");
    expect((await get()).fees).toMatchObject({ collectedCents: 4000, ordinalFeesCents: 500 });
    const mail = db.prepare("SELECT subject FROM email_outbox ORDER BY rowid DESC LIMIT 1").get() as any;
    expect(mail?.subject).toBe("Test receipt for Paid League: $45.00");
  });

  it("changing the price leaves players who paid alone", async () => {
    await join("ben");
    await c.org("PATCH", L(), { feeCents: 5000 });
    expect((await get("ann")).fee.mine).toBe("paid");
    expect((await get("ben")).fee.mine).toBe("due");
    expect((await c.ann("POST", L("/checkout"))).ok).toBe(false);
  });

  it("the organizer can take cash, waive and refund", async () => {
    const stale = await checkout("ben");
    expect((await settle("ben", "markPaid")).ok).toBe(true);
    expect((await settle("ben", "markPaid")).error).toMatch(/nothing to pay/);
    expect((await get()).fees!.players[ids.ben]).toEqual({ status: "paid", paidCents: 5000, method: "organizer" });
    // The old card checkout goes through anyway: that second payment is sent back.
    const before = provider.refunds.length;
    await markOrderPaid(db, stale, "pi_late", provider);
    expect(provider.refunds.slice(before)).toEqual([{ ref: "pi_late", cents: 5500, opts: { accountId: expect.any(String), serviceFeeCents: 500 } }]);
    expect((await get()).fees!.collectedCents).toBe(9000);
    expect((await settle("ben", "refund")).refundedCents).toBe(5000);
    expect(provider.refunds.length).toBe(before + 1); // cash isn't refunded through the card provider
    expect((await get("ben")).fee.mine).toBe("due");
    expect((await settle("ben", "waive")).ok).toBe(true);
    expect((await get("ben")).fee.mine).toBe("waived");
    expect((await settle("ben", "unwaive")).ok).toBe(true);
    expect((await get("ben")).fee.mine).toBe("due");
  });

  it("a double tap refunds once, and a failed refund still counts as paid", async () => {
    provider.fail = true;
    expect((await settle("ann", "refund")).error).toMatch(/Card network is down/);
    provider.fail = false;
    expect((await get("ann")).fee.mine).toBe("paid");
    const before = provider.refunds.length;
    await Promise.all([settle("ann", "refund"), settle("ann", "refund")]);
    expect(provider.refunds.slice(before)).toEqual([expect.objectContaining({ cents: 4500, opts: { accountId: expect.any(String), serviceFeeCents: 500 } })]);
  });

  it("leaving before the first night refunds the fee; paying after leaving is sent back", async () => {
    await payTest("ann", await checkout("ann"));
    expect(deletionBlockers(db, ids.ann).join()).toMatch(/You paid for Paid League/);
    expect((await c.org("DELETE", L())).error).toMatch(/1 player has paid/);
    const before = provider.refunds.length;
    expect(await c.ann("POST", L("/leave"))).toMatchObject({ ok: true, refundedCents: 5500, error: null });
    expect(provider.refunds.length).toBe(before + 1);
    await join("ann");
    const order = await checkout("ann");
    await c.ann("POST", L("/leave"));
    await markOrderPaid(db, order, "pi_gone", provider);
    expect(provider.refunds.at(-1)).toMatchObject({ ref: "pi_gone", cents: 5500 });
  });

  it("once the season starts the organizer decides", async () => {
    for (const p of ["ann", "cat", "dan"]) await join(p);
    await payTest("ann", await checkout("ann"));
    await payTest("cat", await checkout("cat"));
    await payTest("dan", await checkout("dan"));
    const night = await c.org("POST", L("/nights/1/start"), { present: ["ann", "ben", "cat", "dan"].map((p) => ids[p]) });
    expect(night.ok, night.error).toBe(true);
    expect((await get("ann")).fee.refundOnLeave).toBe(false);
    expect((await c.ann("POST", L("/leave"))).refundedCents).toBe(0);
    expect((await get()).fees!.departed).toEqual([{ userId: ids.ann, name: "ann", paidCents: 5000, method: "card" }]);
    // Coming back doesn't mean paying twice.
    await join("ann");
    expect((await get("ann")).fee.mine).toBe("paid");
    await c.ann("POST", L("/leave"));
    expect((await settle("ann", "refund")).refundedCents).toBe(5500);
    expect((await c.org("DELETE", L(`/players/${ids.cat}`), { refund: true })).refundedCents).toBe(5500);
    expect((await c.org("DELETE", L(`/players/${ids.dan}`))).refundedCents).toBe(0);
    expect((await get()).fees!.departed.map((d) => d.name)).toEqual(["dan"]);
    await settle("dan", "refund");
    expect((await c.org("DELETE", L())).ok).toBe(true);
  });
});
