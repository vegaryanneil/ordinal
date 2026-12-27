import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { emptyTournament } from "../src/engine/tournament";
import { createApp, securityHeaders, visitorIp } from "./app";
import { AttemptLimiter, createSession, createUser, findUserByEmail } from "./auth";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";
import { seedDemoStaff } from "./seed";
import { createTournament, siteRoleOf } from "./tournaments";

// Protections from the OWASP review: headers, audit-log flooding, owner emails,
// abuse limits, live-update sockets and the demo owner on public servers.

const TID = "sec";
const OWNER = "boss@example.test";
let server: Server;
let base: string;
let db: DB;
let mail: OutboxMailer;

async function req(method: string, path: string, body?: unknown, cookie = "") {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null), cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

const auditRows = () => (db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;

beforeAll(async () => {
  db = openDb(":memory:");
  createTournament(db, emptyTournament({ id: TID, name: "Sec", venue: "", dates: "", courts: 1 }));
  mail = new OutboxMailer(db);
  const { app, hub } = createApp(db, { requireAccount: false, mail, ownerEmails: [OWNER], limits: { signupsPerIp: 3, loginsPerIp: 4, socketsPerIp: 1 } });
  server = createServer(app);
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
});

describe("security headers", () => {
  it("sends a strict CSP, no framing, nosniff and a referrer policy", async () => {
    const { headers } = await req("GET", "/api/me");
    const csp = headers.get("content-security-policy") ?? "";
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    // HSTS only over https, so local http development isn't pinned.
    expect(headers.get("strict-transport-security")).toBeNull();
    expect(securityHeaders(true)["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
  });
});

describe("audit log flooding", () => {
  it("doesn't record refused actions from signed-out users or for unknown tournaments", async () => {
    const before = auditRows();
    const junk = { type: "dispatchNow", pad: "x".repeat(5000) };
    expect((await req("POST", `/api/tournaments/${TID}/actions`, junk)).status).toBe(401);
    expect((await req("POST", `/api/tournaments/nope-${Date.now()}/actions`, junk)).status).toBe(404);
    expect(auditRows()).toBe(before);
  });

  it("still records a signed-in user's refused action", async () => {
    const u = await createUser(db, "nosy@example.test", "Nosy", "test-password-1");
    const { token } = createSession(db, u.id);
    const before = auditRows();
    expect((await req("POST", `/api/tournaments/${TID}/actions`, { type: "dispatchNow" }, `cs_session=${token}`)).status).toBe(403);
    expect(auditRows()).toBe(before + 1);
  });
});

describe("owner emails", () => {
  it("makes an owner only after the address is confirmed", async () => {
    const s = await req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: OWNER, name: "Boss", password: "long-password-1" });
    expect(s.status).toBe(200);
    const id = findUserByEmail(db, OWNER)!.id;
    expect(siteRoleOf(db, id)).toBeNull();

    await new Promise((r) => setTimeout(r, 20)); // the verify email is sent in the background
    const link = mail.list().find((m) => m.to_email === OWNER)?.text.match(/\/verify\/([\w-]+)/)?.[1];
    expect(link).toBeTruthy();
    expect((await req("POST", "/api/auth/verify", { token: link, password: "long-password-1" })).status).toBe(200);
    expect(siteRoleOf(db, id)).toBe("owner");
  });
});

describe("abuse limits", () => {
  it("reserves the demo email domain", async () => {
    const r = await req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "sneaky@courtside.test", name: "Sneaky", password: "long-password-1" });
    expect(r.status).toBe(400);
  });

  it("limits new accounts per network", async () => {
    // Limit is 3; the owner sign-up and the reserved-domain attempt above already count.
    expect((await req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "a1@example.test", name: "A", password: "long-password-1" })).status).toBe(200);
    expect((await req("POST", "/api/auth/signup", { acceptTerms: true, city: "Austin", state: "TX", email: "a2@example.test", name: "A", password: "long-password-1" })).status).toBe(429);
  });

  it("limits sign-in attempts per network across different emails", async () => {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await req("POST", "/api/auth/login", { email: `spray${i}@example.test`, password: "Password1" })).status);
    expect(codes.slice(0, 4)).toEqual([401, 401, 401, 401]);
    expect(codes[4]).toBe(429);
  });

  it("forgets keys once their window has passed", () => {
    const l = new AttemptLimiter(2, 1000);
    for (let i = 0; i < 50; i++) l.allow(`ip${i}`, 0);
    expect(l.size).toBe(50);
    l.allow("later", 5000);
    expect(l.size).toBe(1);
  });
});

describe("live-update sockets", () => {
  const open = (tid: string) =>
    new Promise<{ code: number | null; ws: WebSocket }>((resolve) => {
      const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?tournament=${tid}`);
      const timer = setTimeout(() => resolve({ code: null, ws }), 300); // still open
      ws.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, ws });
      });
    });

  it("refuses unknown tournaments and caps sockets per address", async () => {
    expect((await open("does-not-exist")).code).toBe(1008);
    const first = await open(TID);
    expect(first.code).toBeNull();
    expect((await open(TID)).code).toBe(1013);
    first.ws.close();
    await new Promise((r) => setTimeout(r, 50));
    const again = await open(TID);
    expect(again.code).toBeNull();
    again.ws.close();
  });
});

describe("demo owner on a public server", () => {
  it("isn't created, and an existing one loses the role and is signed out", async () => {
    const local = openDb(":memory:");
    await seedDemoStaff(local, { NODE_ENV: "development" });
    const owner = findUserByEmail(local, "owner@courtside.test")!;
    expect(siteRoleOf(local, owner.id)).toBe("owner");
    createSession(local, owner.id);

    await seedDemoStaff(local, { NODE_ENV: "production" });
    expect(siteRoleOf(local, owner.id)).toBeNull();
    expect(local.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(owner.id)).toEqual({ n: 0 });

    const fresh = openDb(":memory:");
    await seedDemoStaff(fresh, { NODE_ENV: "production" });
    expect(findUserByEmail(fresh, "owner@courtside.test")).toBeUndefined();
  });
});

describe("one address for the site", () => {
  it("moves page visits from www. and the old address to the main one, keeping the path", async () => {
    const db2 = openDb(":memory:");
    const { app: app2 } = createApp(db2, { requireAccount: false, publicUrl: "https://ordinalpickleball.com", redirectHosts: ["www.ordinalpickleball.com", "old.fly.dev"] });
    const srv = createServer(app2);
    await new Promise<void>((r) => srv.listen(0, r));
    const port = (srv.address() as AddressInfo).port;
    // fetch() won't send a made-up Host header, so use a plain request.
    const get = (host: string, path: string, method = "GET") =>
      new Promise<{ status: number; headers: { get: (k: string) => string | null } }>((resolve, reject) => {
        const r = httpRequest({ port, path, method, headers: { host } }, (res) => {
          res.resume();
          resolve({ status: res.statusCode ?? 0, headers: { get: (k) => (res.headers[k] as string | undefined) ?? null } });
        });
        r.on("error", reject);
        r.end();
      });
    try {
      for (const host of ["www.ordinalpickleball.com", "old.fly.dev", "OLD.fly.dev:443"]) {
        const res = await get(host, "/t/abc/events?x=1");
        expect(res.status).toBe(301);
        expect(res.headers.get("location")).toBe("https://ordinalpickleball.com/t/abc/events?x=1");
      }
      // The main address, other hosts and form posts are left alone.
      expect((await get("ordinalpickleball.com", "/api/me")).status).toBe(200);
      expect((await get("localhost", "/api/me")).status).toBe(200);
      expect((await get("old.fly.dev", "/api/auth/logout", "POST")).status).not.toBe(301);
    } finally {
      srv.close();
    }
  });
});

describe("visitor addresses behind Fly", () => {
  const fake = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: "10.0.0.9" } }) as never;

  it("reads Fly-Client-IP behind the proxy, and ignores proxy headers otherwise", () => {
    expect(visitorIp(fake({ "fly-client-ip": "65.184.209.7", "x-forwarded-for": "65.184.209.7, 66.241.124.1" }), true)).toBe("65.184.209.7");
    expect(visitorIp(fake({ "x-forwarded-for": "1.2.3.4, 66.241.124.1" }), true)).toBe("66.241.124.1");
    expect(visitorIp(fake({ "fly-client-ip": "not an address <script>" }), true)).toBe("10.0.0.9");
    expect(visitorIp(fake({ "fly-client-ip": "65.184.209.7" }), false)).toBe("10.0.0.9"); // not behind a proxy: a visitor can't pick their address
  });

  it("gives each visitor their own sign-in limit instead of sharing the proxy's", async () => {
    const { app } = createApp(openDb(":memory:"), { requireAccount: false, trustProxy: true, limits: { loginsPerIp: 2 } });
    const s = createServer(app);
    await new Promise<void>((r) => s.listen(0, r));
    const url = `http://localhost:${(s.address() as AddressInfo).port}/api/auth/login`;
    const login = (ip: string, i: number) =>
      fetch(url, { method: "POST", headers: { "content-type": "application/json", "fly-client-ip": ip }, body: JSON.stringify({ email: `v${i}@example.test`, password: "nope-nope-1" }) }).then((r) => r.status);
    try {
      expect([await login("203.0.113.1", 1), await login("203.0.113.1", 2), await login("203.0.113.1", 3)]).toEqual([401, 401, 429]);
      expect(await login("203.0.113.2", 4)).toBe(401); // a different visitor isn't locked out
    } finally {
      s.close();
    }
  });
});
