import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPlayers, emptyTournament } from "../src/engine/tournament";
import { deleteAccount, deletionBlockers } from "./accountDeletion";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { addDirector, createTournament, linkPlayer } from "./tournaments";

const PW = "correct-horse-1";
let db: DB;
let server: Server;
let base = "";

async function req(cookie: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null), cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
const login = async (email: string) => (await req("", "POST", "/api/auth/login", { email, password: PW })).cookie;

beforeAll(async () => {
  db = openDb(":memory:");
  const { app } = createApp(db, { requireAccount: false });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server?.close());

describe("account deletion", () => {
  it("asks a sole director to hand over an upcoming tournament first", async () => {
    const td = await createUser(db, "td@example.test", "Tara", PW);
    createTournament(db, { ...emptyTournament({ id: "spring", name: "Spring Open", venue: "", dates: "", courts: 2 }), startDate: "2099-04-01" });
    addDirector(db, "spring", td.id);
    expect(deletionBlockers(db, td.id)).toEqual([expect.stringContaining("only Tournament Director of Spring Open")]);
    expect(() => deleteAccount(db, td.id)).toThrow(/Spring Open/);
    // A second director clears it.
    const co = await createUser(db, "co@example.test", "Cole", PW);
    addDirector(db, "spring", co.id);
    expect(deletionBlockers(db, td.id)).toEqual([]);
  });

  it("needs the password, then erases the person and keeps played results", async () => {
    const pat = await createUser(db, "pat@example.test", "Pat Player", PW);
    createTournament(db, addPlayers(emptyTournament({ id: "past", name: "Past Cup", venue: "", dates: "", courts: 1 }), [{ id: "p1", name: "Pat P." }]));
    linkPlayer(db, "past", "p1", pat.id);
    db.prepare("UPDATE users SET phone = '+15555550100', phone_verified_at = 1, birth_date = '1990-01-01', gender = 'female' WHERE id = ?").run(pat.id);

    db.prepare("INSERT INTO clubs (id, slug, name, color, created_at) VALUES ('ci', 'ci', 'Invite Club', '#122d28', 1)").run();
    db.prepare("INSERT INTO club_invites (id, club_id, email, role, token_hash, created_at, expires_at) VALUES ('i1', 'ci', 'pat@example.test', 'player', 'h', 1, 9e12)").run();

    const cookie = await login("pat@example.test");
    expect((await req(cookie, "GET", "/api/account/deletion")).json).toEqual({ ok: true, blockers: [] });
    expect((await req(cookie, "POST", "/api/account/delete", { password: "wrong-password" })).status).toBe(401);
    const del = await req(cookie, "POST", "/api/account/delete", { password: PW });
    expect(del.status).toBe(200);

    const row = db.prepare("SELECT name, email, phone, phone_verified_at, birth_date, gender, password_hash, deleted_at FROM users WHERE id = ?").get(pat.id) as Record<string, unknown>;
    expect(row).toMatchObject({ name: "Deleted account", phone: null, phone_verified_at: null, birth_date: null, gender: null, password_hash: "" });
    expect(row.email).not.toContain("pat@");
    expect(row.deleted_at).toBeGreaterThan(0);
    // An invite sent to their address is forgotten too.
    expect(db.prepare("SELECT COUNT(*) AS n FROM club_invites WHERE email LIKE 'pat@%'").get()).toEqual({ n: 0 });
    // Signed out everywhere, can't sign back in, and the email is free again.
    expect((await req(cookie, "GET", "/api/account/deletion")).status).toBe(401);
    expect((await req("", "POST", "/api/auth/login", { email: "pat@example.test", password: PW })).status).toBe(401);
    expect((await req("", "POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "pat@example.test", name: "Pat", password: PW })).status).toBe(200);
    // The played result stays with the tournament's player, unlinked.
    expect(db.prepare("SELECT user_id FROM player_links WHERE tournament_id = 'past' AND player_id = 'p1'").get()).toEqual({ user_id: null });
  });
});
