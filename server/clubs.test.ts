import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app";
import { createUser, markEmailVerified } from "./auth";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";

const ADDR = { street: "1 Test Way", city: "Austin", state: "TX", postalCode: "78701" };

// Clubs: self-serve signup, invites, roles, and keeping each club's events separate.

const PW = "test-password-1";
let server: Server;
let base: string;
let db: DB;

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
  login(email: string) {
    return this.req("POST", "/api/auth/login", { email, password: PW });
  }
}

/** The newest invite link sent to this address. */
function inviteToken(to: string): string {
  const row = db.prepare("SELECT text FROM email_outbox WHERE to_email = ? ORDER BY created_at DESC LIMIT 1").get(to) as { text: string };
  return /\/clubs\/join\/([\w-]+)/.exec(row.text)![1];
}

const ann = new Client(); // starts Lakeside
const bob = new Client(); // invited to Lakeside as staff
const zoe = new Client(); // starts Harbor, a different club
const eve = new Client(); // nobody

beforeAll(async () => {
  db = openDb(":memory:");
  for (const [email, name] of [
    ["ann@example.test", "Ann"],
    ["bob@example.test", "Bob"],
    ["zoe@example.test", "Zoe"],
    ["eve@example.test", "Eve"],
  ])
    await createUser(db, email, name, PW);
  const { app } = createApp(db, { requireAccount: false, mail: new OutboxMailer(db) });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  await ann.login("ann@example.test");
  await bob.login("bob@example.test");
  await zoe.login("zoe@example.test");
  await eve.login("eve@example.test");
});

afterAll(() => server.close());

let lakesideTid = "";
let harborTid = "";

describe("clubs", () => {
  it("lets anyone signed in start a club and become its admin", async () => {
    expect((await new Client().req("POST", "/api/clubs", { name: "Nope", color: "#2f47c9" })).status).toBe(401);
    const bad = await ann.req("POST", "/api/clubs", { name: "L", color: "blue" });
    expect(bad.status).toBe(400);
    const r = await ann.req("POST", "/api/clubs", { name: "Lakeside Pickleball Club", color: "#0F766E", tagline: "Dink responsibly" });
    expect(r.json.club).toEqual({ slug: "lakeside-pickleball-club", name: "Lakeside Pickleball Club", color: "#0f766e", tagline: "Dink responsibly" });
    const mine = await ann.req("GET", "/api/clubs/mine");
    expect(mine.json.clubs).toEqual([expect.objectContaining({ slug: "lakeside-pickleball-club", role: "admin" })]);
    // A second club with the same name gets its own address.
    const z = await zoe.req("POST", "/api/clubs", { name: "Lakeside Pickleball Club", color: "#be123c" });
    expect(z.json.club.slug).toBe("lakeside-pickleball-club-2");
    await zoe.req("PUT", "/api/clubs/lakeside-pickleball-club-2", { name: "Harbor Paddle", tagline: "" });
    expect((await zoe.req("GET", "/api/clubs/lakeside-pickleball-club-2")).json.club.name).toBe("Harbor Paddle");
  });

  it("creates tournaments inside a club, branded with it", async () => {
    // No site role and no club pick: told to pick a club.
    expect((await ann.req("POST", "/api/tournaments", { name: "Spring Open", courts: 4 })).json.error).toMatch(/Pick which of your clubs/);
    expect((await eve.req("POST", "/api/tournaments", { name: "Eve Open", courts: 2 })).json.error).toMatch(/Start a club/);
    const r = await ann.req("POST", "/api/tournaments", { address: ADDR, name: "Spring Open", courts: 4, club: "lakeside-pickleball-club" });
    expect(r.status).toBe(200);
    lakesideTid = r.json.tournament.id;
    expect(r.json.tournament.role).toBe("director");
    expect(r.json.tournament.club).toMatchObject({ slug: "lakeside-pickleball-club", color: "#0f766e" });
    const h = await zoe.req("POST", "/api/tournaments", { address: ADDR, name: "Harbor Classic", courts: 2, club: "lakeside-pickleball-club-2" });
    harborTid = h.json.tournament.id;
    // Someone else's club can't host your tournament.
    expect((await zoe.req("POST", "/api/tournaments", { address: ADDR, name: "Sneaky", courts: 2, club: "lakeside-pickleball-club" })).status).toBe(403);
    const me = await ann.req("GET", `/api/me?tournament=${lakesideTid}`);
    expect(me.json.club.name).toBe("Lakeside Pickleball Club");
    expect(me.json.role).toBe("director");
  });

  it("invites staff by email; the link only works for that email", async () => {
    expect((await bob.req("POST", "/api/clubs/lakeside-pickleball-club/invites", { email: "eve@example.test", role: "staff" })).status).toBe(403);
    const r = await ann.req("POST", "/api/clubs/lakeside-pickleball-club/invites", { email: "Bob@Example.test", role: "staff" });
    expect(r.json.invites).toEqual([expect.objectContaining({ email: "bob@example.test", role: "staff" })]);
    const token = inviteToken("bob@example.test");
    const info = await bob.req("GET", `/api/club-invites/${token}`);
    expect(info.json.invite).toMatchObject({ role: "staff", matches: true, club: { name: "Lakeside Pickleball Club" } });
    expect((await eve.req("POST", `/api/club-invites/${token}/accept`, {})).status).toBe(403);
    expect((await bob.req("POST", `/api/club-invites/${token}/accept`, {})).status).toBe(200);
    expect((await bob.req("POST", `/api/club-invites/${token}/accept`, {})).status).toBe(410); // used
    // Staff are Co-Tournament Directors on the club's tournaments.
    expect((await bob.req("GET", `/api/me?tournament=${lakesideTid}`)).json.role).toBe("co_director");
    const staff = await ann.req("GET", `/api/tournaments/${lakesideTid}/directors`);
    expect(staff.json.directors).toEqual([
      expect.objectContaining({ name: "Ann", role: "director", clubRole: "admin" }),
      expect.objectContaining({ name: "Bob", role: "co_director", clubRole: "staff" }),
    ]);
    expect((await ann.req("DELETE", `/api/tournaments/${lakesideTid}/directors/${staff.json.directors[1].userId}`, {})).json.error).toMatch(/club's page/);
  });

  it("accepts from the Account page only with a confirmed email", async () => {
    await ann.req("POST", "/api/clubs/lakeside-pickleball-club/invites", { email: "eve@example.test", role: "director" });
    const pending = (await eve.req("GET", "/api/clubs/mine")).json.invites;
    expect(pending).toEqual([expect.objectContaining({ role: "director", club: expect.objectContaining({ slug: "lakeside-pickleball-club" }) })]);
    expect((await eve.req("POST", `/api/club-invites/pending/${pending[0].id}/accept`, {})).json.error).toMatch(/Confirm your email/);
    const eveId = (db.prepare("SELECT id FROM users WHERE email = 'eve@example.test'").get() as { id: string }).id;
    markEmailVerified(db, eveId);
    expect((await eve.req("POST", `/api/club-invites/pending/${pending[0].id}/accept`, {})).status).toBe(200);
    expect((await eve.req("GET", `/api/me?tournament=${lakesideTid}`)).json.role).toBe("director");
  });

  it("keeps each club's events and people separate", async () => {
    // Lakeside's admin has no power over Harbor's tournament...
    expect((await ann.req("GET", `/api/me?tournament=${harborTid}`)).json.role).toBe(null);
    expect((await ann.req("GET", `/api/tournaments/${harborTid}/directors`)).status).toBe(403);
    expect((await ann.req("POST", `/api/tournaments/${harborTid}/actions`, { type: "updateSettings", settings: {} })).status).toBe(403);
    expect((await bob.req("GET", `/api/tournaments/${harborTid}/roster`)).status).toBe(403);
    // ...and Harbor's admin can't see Lakeside's members or invites, or change them.
    const seen = (await zoe.req("GET", "/api/clubs/lakeside-pickleball-club")).json.club;
    expect(seen.members).toBe(null);
    expect(seen.invites).toBe(null);
    expect(seen.tournaments.map((t: { id: string }) => t.id)).toEqual([lakesideTid]); // its public events are still listed
    expect((await zoe.req("PUT", "/api/clubs/lakeside-pickleball-club", { color: "#000000" })).status).toBe(403);
    // Staff see members but not invites.
    const bobView = (await bob.req("GET", "/api/clubs/lakeside-pickleball-club")).json.club;
    expect(bobView.members.map((m: { name: string }) => m.name)).toEqual(["Ann", "Eve", "Bob"]);
    expect(bobView.invites).toBe(null);
  });

  it("manages roles and keeps at least one admin", async () => {
    const annId = (db.prepare("SELECT id FROM users WHERE email = 'ann@example.test'").get() as { id: string }).id;
    const bobId = (db.prepare("SELECT id FROM users WHERE email = 'bob@example.test'").get() as { id: string }).id;
    expect((await ann.req("PUT", `/api/clubs/lakeside-pickleball-club/members/${annId}`, { role: "staff" })).json.error).toMatch(/at least one admin/);
    expect((await bob.req("PUT", `/api/clubs/lakeside-pickleball-club/members/${bobId}`, { role: "admin" })).status).toBe(403);
    await ann.req("PUT", `/api/clubs/lakeside-pickleball-club/members/${bobId}`, { role: "director" });
    expect((await bob.req("GET", `/api/me?tournament=${lakesideTid}`)).json.role).toBe("director");
    // Leaving the club removes the tournament role it gave.
    expect((await bob.req("DELETE", `/api/clubs/lakeside-pickleball-club/members/${bobId}`, {})).status).toBe(200);
    expect((await bob.req("GET", `/api/me?tournament=${lakesideTid}`)).json.role).toBe(null);
  });
});
