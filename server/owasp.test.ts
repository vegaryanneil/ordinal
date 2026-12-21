import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { emptyTournament } from "../src/engine/tournament";
import { createApp, sameSiteOrigin, securityHeaders } from "./app";
import { validateSignup } from "./auth";
import { openDb, type DB } from "./db";
import { passwordProblem } from "./passwordPolicy";
import { maskEmail, setSecuritySink } from "./securityLog";
import { createTournament } from "./tournaments";

// The second OWASP Top 10 pass: socket origin checks (A01), tighter headers
// (A05), Sec-Fetch-Site CSRF defence (A01), password rules and fresh sessions
// on sign-in (A07), and the security event log (A09).

const TID = "owasp";
let server: Server;
let base: string;
let host: string;
let db: DB;
const events: Record<string, unknown>[] = [];

async function req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null), cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

beforeAll(async () => {
  setSecuritySink((line) => events.push(JSON.parse(line)));
  db = openDb(":memory:");
  createTournament(db, emptyTournament({ id: TID, name: "Owasp", venue: "", dates: "", courts: 1 }));
  const { app, hub } = createApp(db, { requireAccount: false });
  server = createServer(app);
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as AddressInfo).port;
  base = `http://localhost:${port}`;
  host = `localhost:${port}`;
});

afterAll(() => {
  server?.close();
  setSecuritySink((line) => console.warn(line));
});

describe("headers (A05)", () => {
  it("pins live updates to the public address and adds the newer isolation headers", () => {
    const h = securityHeaders(true, "https://ordinalpickleball.com");
    expect(h["Content-Security-Policy"]).toContain("connect-src 'self' wss://ordinalpickleball.com");
    expect(h["Content-Security-Policy"]).not.toMatch(/connect-src[^;]* ws: /);
    expect(h["Content-Security-Policy"]).toContain("upgrade-insecure-requests");
    expect(h["Cross-Origin-Resource-Policy"]).toBe("same-origin");
    expect(h["X-Permitted-Cross-Domain-Policies"]).toBe("none");
    expect(h["Permissions-Policy"]).toContain("browsing-topics=()");
  });
  it("keeps local development working over plain http", () => {
    const h = securityHeaders(false);
    expect(h["Content-Security-Policy"]).toContain("connect-src 'self' ws: wss:");
    expect(h["Content-Security-Policy"]).not.toContain("upgrade-insecure-requests");
  });
});

describe("cross-site requests (A01)", () => {
  it("matches only this site's own origin", () => {
    expect(sameSiteOrigin("https://ordinalpickleball.com", "ordinalpickleball.com")).toBe(true);
    expect(sameSiteOrigin("https://evil.example", "ordinalpickleball.com")).toBe(false);
    expect(sameSiteOrigin("null", "ordinalpickleball.com")).toBe(false);
    expect(sameSiteOrigin("https://ordinalpickleball.com", undefined)).toBe(false);
  });
  it("refuses writes the browser labels cross-site, even without an Origin header, and logs them", async () => {
    const before = events.length;
    const r = await req("POST", "/api/auth/login", { email: "a@b.test", password: "whatever-123" }, { "sec-fetch-site": "cross-site" });
    expect(r.status).toBe(403);
    expect(events.slice(before).some((e) => e.security === "csrf_blocked")).toBe(true);
  });
  it("still allows same-origin writes", async () => {
    const r = await req("POST", "/api/auth/login", { email: "nobody@example.test", password: "whatever-123" }, { "sec-fetch-site": "same-origin", origin: base });
    expect(r.status).toBe(401);
  });
});

describe("live-update sockets (A01)", () => {
  const open = (origin?: string) =>
    new Promise<"open" | "refused">((resolve) => {
      const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?tournament=${TID}`, origin ? { origin } : {});
      ws.on("open", () => {
        ws.close();
        resolve("open");
      });
      ws.on("error", () => resolve("refused"));
      ws.on("unexpected-response", () => resolve("refused"));
    });
  it("refuses a handshake from another site's page", async () => {
    expect(await open("https://evil.example")).toBe("refused");
    expect(events.some((e) => e.security === "socket_origin_blocked")).toBe(true);
  });
  it("accepts this site's own pages and non-browser clients", async () => {
    expect(await open(`http://${host}`)).toBe("open");
    expect(await open()).toBe("open");
  });
});

describe("passwords and sessions (A07)", () => {
  it("refuses common passwords and ones built from your name or email", () => {
    expect(passwordProblem("password123")).toMatch(/too common/);
    expect(passwordProblem("Pickleball1")).toMatch(/too common/);
    expect(passwordProblem("aaaaaaaaaa")).toMatch(/repeated/);
    expect(passwordProblem("short")).toMatch(/at least 8/);
    expect(passwordProblem("jordan-smith-99", { email: "jordan.smith@example.test", name: "Jordan Smith" })).toMatch(/name or email/);
    expect(passwordProblem("dink and drive 42", { email: "jo@example.test", name: "Jo" })).toBeNull();
    expect(validateSignup("ann@example.test", "Ann", "qwerty123")).toMatch(/too common/);
  });
  it("refuses a common password at sign-up", async () => {
    const r = await req("POST", "/api/auth/signup", { email: "carl@example.test", name: "Carl", password: "letmein", acceptTerms: true });
    expect(r.status).toBe(400);
  });
  it("ends the browser's previous session when someone signs in again", async () => {
    const signup = await req("POST", "/api/auth/signup", { email: "dana@example.test", name: "Dana", password: "serve it deep 7", acceptTerms: true });
    expect(signup.status).toBe(200);
    const first = signup.cookie;
    const login = await req("POST", "/api/auth/login", { email: "dana@example.test", password: "serve it deep 7" }, { cookie: first });
    expect(login.status).toBe(200);
    expect(login.cookie).not.toBe(first);
    const stale = await req("GET", "/api/me", undefined, { cookie: first });
    expect(stale.json?.user ?? null).toBeNull();
    const fresh = await req("GET", "/api/me", undefined, { cookie: login.cookie });
    expect(fresh.json?.user?.email).toBe("dana@example.test");
  });
});

describe("security event log (A09)", () => {
  it("records failed sign-ins without the password or the full email", async () => {
    const before = events.length;
    await req("POST", "/api/auth/login", { email: "erin@example.test", password: "not-the-password" });
    const e = events.slice(before).find((x) => x.security === "login_failed");
    expect(e).toBeTruthy();
    expect(JSON.stringify(e)).not.toContain("not-the-password");
    expect(e!.email).toBe("e***@example.test");
  });
  it("masks emails", () => {
    expect(maskEmail("someone@club.example")).toBe("s***@club.example");
    expect(maskEmail("bad")).toBe("***");
    expect(maskEmail(42)).toBe("");
  });
});
