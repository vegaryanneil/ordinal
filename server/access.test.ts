import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { emptyTournament } from "../src/engine/tournament";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { createTournament } from "./tournaments";

// The hard lock: app data needs an account or a guest session. Signing in, invite
// links and the landing page's teaser stay open.

const TID = "t-lock";
const PW = "test-password-1";
let server: Server;
let base: string;
let db: DB;

class Client {
  cookies: Record<string, string> = {};
  async req(method: string, path: string, body?: unknown) {
    const cookie = Object.entries(this.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const set of res.headers.getSetCookie()) {
      const [pair] = set.split(";");
      const i = pair.indexOf("=");
      const [k, v] = [pair.slice(0, i), pair.slice(i + 1)];
      if (v) this.cookies[k] = v;
      else delete this.cookies[k];
    }
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  }
  /** Resolves with the close code, or "open" if the socket stayed open. */
  socket(): Promise<number | "open"> {
    const cookie = Object.entries(this.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?tournament=${TID}`, { headers: cookie ? { cookie } : {} });
    return new Promise((resolve) => {
      ws.on("close", (code) => resolve(code));
      ws.on("open", () =>
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            resolve("open");
            ws.close();
          }
        }, 150),
      );
    });
  }
}

beforeAll(async () => {
  db = openDb(":memory:");
  const t = emptyTournament({ id: TID, name: "Lock Test", venue: "", dates: "", courts: 2 });
  createTournament(db, t);
  await createUser(db, "ann@example.test", "Ann", PW);
  const { app, hub } = createApp(db);
  hub.prime(TID, t);
  server = createServer(app);
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

describe("without an account", () => {
  it("refuses app data and live updates", async () => {
    const c = new Client();
    for (const path of ["/api/tournaments", `/api/tournaments/${TID}`, `/api/tournaments/${TID}/registration`, "/api/discover"]) {
      const r = await c.req("GET", path);
      expect(r.status, path).toBe(401);
      expect(r.json.needAccount).toBe(true);
    }
    expect(await c.socket()).toBe(1008);
  });

  it("can still sign in, check the session, and see the landing teaser", async () => {
    const c = new Client();
    const me = await c.req("GET", `/api/me?tournament=${TID}`);
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({ user: null, guest: false, club: null });
    expect((await c.req("GET", "/api/landing")).status).toBe(200);
    expect((await c.req("GET", "/api/invites/not-a-real-token")).status).not.toBe(401);
    expect((await c.req("POST", "/api/auth/login", { email: "ann@example.test", password: PW })).status).toBe(200);
    expect((await c.req("GET", "/api/tournaments")).status).toBe(200);
    expect(await c.socket()).toBe("open");
  });
});

describe("guests", () => {
  it("can read the app and watch live once they continue as a guest", async () => {
    const c = new Client();
    expect((await c.req("POST", "/api/auth/guest", {})).json.ok).toBe(true);
    expect(c.cookies.cs_guest).toBeTruthy();
    expect((await c.req("GET", "/api/me")).json).toMatchObject({ user: null, guest: true });
    expect((await c.req("GET", "/api/tournaments")).status).toBe(200);
    expect((await c.req("GET", `/api/tournaments/${TID}`)).status).toBe(200);
    expect(await c.socket()).toBe("open");
  });

  it("still need an account to do anything", async () => {
    const c = new Client();
    await c.req("POST", "/api/auth/guest", {});
    const r = await c.req("POST", `/api/tournaments/${TID}/registration/register`, { divisionId: "x" });
    expect(r.status).toBe(401);
  });

  it("lose access when they sign out, and a made-up guest cookie doesn't work", async () => {
    const c = new Client();
    await c.req("POST", "/api/auth/guest", {});
    await c.req("POST", "/api/auth/logout", {});
    expect((await c.req("GET", "/api/tournaments")).status).toBe(401);
    const fake = new Client();
    fake.cookies.cs_guest = "made-up";
    expect((await fake.req("GET", "/api/tournaments")).status).toBe(401);
    expect(await fake.socket()).toBe(1008);
  });

  it("aren't marked as guests once signed in", async () => {
    const c = new Client();
    await c.req("POST", "/api/auth/guest", {});
    await c.req("POST", "/api/auth/login", { email: "ann@example.test", password: PW });
    expect((await c.req("GET", "/api/me")).json).toMatchObject({ user: { name: "Ann" }, guest: false });
  });
});
