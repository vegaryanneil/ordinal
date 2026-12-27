import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { emptyTournament } from "../src/engine/tournament";
import { createApp, emailTag, sameSiteOrigin } from "./app";
import { createEmailToken, createUser, passwordProblem, userForToken } from "./auth";
import { openDb, type DB } from "./db";
import { createTournament } from "./tournaments";

// Sign-in protections: password rules, a fresh session at every sign-in,
// the security log, and live-update sockets refused to other websites.

const TID = "signin";
let server: Server;
let base: string;
let db: DB;

async function req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null), cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
const tokenOf = (cookie: string) => decodeURIComponent(cookie.split("=")[1] ?? "");

beforeAll(async () => {
  db = openDb(":memory:");
  createTournament(db, emptyTournament({ id: TID, name: "Sign-in", venue: "", dates: "", courts: 1 }));
  const { app, hub } = createApp(db, { requireAccount: false });
  server = createServer(app);
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server?.close();
});

describe("password rules", () => {
  it("refuses short, common, simple and personal passwords", () => {
    expect(passwordProblem("short1")).toMatch(/at least 8/);
    for (const pw of ["password", "Password123!", "qwerty123", "iloveyou", "Pickleball2026", "letmein!!"]) expect(passwordProblem(pw), pw).toMatch(/too common/);
    for (const pw of ["12345678", "87654321", "bcdefghij", "aaaaaaaa", "abcabcabc", "12121212"]) expect(passwordProblem(pw), pw).toMatch(/too easy/);
    expect(passwordProblem("Rivera-court-77", "sam@example.test", "Jordan Rivera")).toMatch(/name or email/);
    expect(passwordProblem("go-samwise-go", "samwise.g@example.test", "Sam G")).toMatch(/name or email/);
  });

  it("accepts ordinary strong passwords, and short names don't block common words", () => {
    expect(passwordProblem("purple-lantern-river", "jo@example.test", "Jo Smith")).toBeNull();
    expect(passwordProblem("planner on the bay", "ann@example.test", "Ann Lee")).toBeNull();
    expect(passwordProblem("correct horse battery staple")).toBeNull();
  });

  it("is enforced at sign-up and on password reset, without using up the reset link", async () => {
    const weak = await req("POST", "/api/auth/signup", { email: "weak@example.test", name: "Weak Pat", password: "password1", acceptTerms: true, city: "Austin", state: "TX" });
    expect(weak.status).toBe(400);
    expect(weak.json.error).toMatch(/too common/);

    const user = await createUser(db, "resetme@example.test", "Morgan Reyes", "first-strong-pass-9");
    const token = createEmailToken(db, user.id, "reset", user.email);
    const personal = await req("POST", "/api/auth/reset", { token, password: "morgan-2026!" });
    expect(personal.status).toBe(400);
    expect(personal.json.error).toMatch(/name or email/);
    const good = await req("POST", "/api/auth/reset", { token, password: "violet-harbor-lamp" });
    expect(good.status).toBe(200);
  });
});

describe("sessions", () => {
  it("starts a fresh session at every sign-in and ends the one the browser had", async () => {
    await createUser(db, "fresh@example.test", "Fresh Pat", "violet-harbor-lamp");
    const first = await req("POST", "/api/auth/login", { email: "fresh@example.test", password: "violet-harbor-lamp" });
    expect(first.status).toBe(200);
    expect(userForToken(db, tokenOf(first.cookie))?.email).toBe("fresh@example.test");

    const second = await req("POST", "/api/auth/login", { email: "fresh@example.test", password: "violet-harbor-lamp" }, { cookie: first.cookie });
    expect(second.status).toBe(200);
    expect(tokenOf(second.cookie)).not.toBe(tokenOf(first.cookie));
    expect(userForToken(db, tokenOf(first.cookie))).toBeNull(); // the old session no longer works
    expect(userForToken(db, tokenOf(second.cookie))?.email).toBe("fresh@example.test");
  });
});

describe("security log", () => {
  it("records failed sign-ins and blocked cross-site requests without the email address", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await req("POST", "/api/auth/login", { email: "nobody@example.test", password: "wrong-password-1" });
      await req("POST", "/api/auth/login", { email: "x@example.test", password: "y" }, { origin: "https://evil.example" });
      const lines = warn.mock.calls.map((c) => String(c[0]));
      const failed = lines.find((l) => l.includes("failed sign-in"));
      expect(failed).toContain("[security]");
      expect(failed).toContain(`email=${emailTag("nobody@example.test")}`);
      expect(lines.join("\n")).not.toContain("nobody@example.test");
      expect(lines.join("\n")).not.toContain("wrong-password-1");
      expect(lines.some((l) => l.includes("cross-site request blocked") && l.includes("evil.example"))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("live-update sockets from other websites", () => {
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

  it("refuses another site's origin but allows this site and apps that send none", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await open("https://evil.example")).toBe("refused");
      expect(await open(base)).toBe("open");
      expect(await open()).toBe("open");
      expect(warn.mock.calls.some((c) => String(c[0]).includes("cross-site socket blocked"))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it("compares origins by host", () => {
    expect(sameSiteOrigin(undefined, "a.test")).toBe(true);
    expect(sameSiteOrigin("https://a.test", "a.test")).toBe(true);
    expect(sameSiteOrigin("https://a.test.evil.example", "a.test")).toBe(false);
    expect(sameSiteOrigin("not a url", "a.test")).toBe(false);
  });
});
