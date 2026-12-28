import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app";
import { createUser, findUserByEmail } from "./auth";
import { createClub } from "./clubs";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";
import { cleanFileName } from "./media";
import { sniffMime } from "../src/shared/media";
import { STANDARD_BRACKETS } from "../src/shared/standardBrackets";

// Tournament flyers and sponsors: only directors change them, only real images
// and PDFs get in, and everyone can see them.

const PW = "test-password-1";
const ADDR = { street: "1 Test Way", city: "Austin", state: "TX", postalCode: "78701" };
/** The other details every new tournament needs. */
const DETAILS = { venue: "Test Courts", startDate: "2099-03-06", endDate: "2099-03-07" };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
const PDF = Buffer.from("%PDF-1.4\n% test flyer\n");
const GIF = Buffer.from("GIF89a....");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

let server: Server;
let base: string;
let db: DB;
let tid = "";
const jar: Record<string, string> = {};

async function req(who: string | null, method: string, path: string, body?: unknown, type?: string) {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": type ?? (raw ? "application/octet-stream" : "application/json") } : {}),
      ...(who && jar[who] ? { cookie: jar[who] } : {}),
    },
    body: body === undefined ? undefined : raw ? (body as Buffer) : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set && who) jar[who] = set.split(";")[0];
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

beforeAll(async () => {
  db = openDb(":memory:");
  await createUser(db, "ann@example.test", "Ann", PW);
  await createUser(db, "bob@example.test", "Bob", PW);
  const { app } = createApp(db, { requireAccount: false, mail: new OutboxMailer(db), limits: { uploadsPerUser: 1000 } });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  await req("ann", "POST", "/api/auth/login", { email: "ann@example.test", password: PW });
  await req("bob", "POST", "/api/auth/login", { email: "bob@example.test", password: PW });
  createClub(db, findUserByEmail(db, "ann@example.test")!.id, { name: "Harbor Paddle", color: "#0f766e" });
  tid = (await req("ann", "POST", "/api/tournaments", { name: "Harbor Open", courts: 2, club: "harbor-paddle", address: ADDR, ...DETAILS })).json.tournament.id;
});
afterAll(() => server.close());

const T = () => `/api/tournaments/${tid}`;
const state = async () => (await req(null, "GET", T())).json.state;

describe("file checks", () => {
  it("knows files by their first bytes", () => {
    expect(sniffMime(PNG)).toBe("image/png");
    expect(sniffMime(JPEG)).toBe("image/jpeg");
    expect(sniffMime(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffMime(PDF)).toBe("application/pdf");
    expect(sniffMime(GIF)).toBe(null);
    expect(sniffMime(SVG)).toBe(null);
  });
  it("tidies download names", () => {
    expect(cleanFileName("Spring Open <flyer>.PNG", "image/png")).toBe("Spring Open flyer.png");
    expect(cleanFileName("../../etc/passwd", "application/pdf")).toBe("....etcpasswd.pdf");
    expect(cleanFileName("", "image/jpeg")).toBe("flyer.jpg");
    expect(cleanFileName("x.pdf", "image/png")).toBe("x.png"); // named by what it really is
  });
});

describe("flyer", () => {
  it("lets only directors upload one, and only images or a PDF", async () => {
    expect((await req(null, "PUT", `${T()}/flyer?name=a.png`, PNG)).status).toBe(401);
    expect((await req("bob", "PUT", `${T()}/flyer?name=a.png`, PNG)).status).toBe(403);
    // The claimed type doesn't matter; the bytes do.
    expect((await req("ann", "PUT", `${T()}/flyer?name=a.png`, SVG, "image/png")).json.error).toBe("Use a JPEG, PNG or WebP image, or a PDF.");
    expect((await req("ann", "PUT", `${T()}/flyer?name=a.gif`, GIF)).status).toBe(415);
    expect((await req("ann", "PUT", `${T()}/flyer`, Buffer.alloc(0))).status).toBe(400);
    // A form on another site can only send these types, so they're refused.
    for (const type of ["text/plain", "multipart/form-data; boundary=x", "application/x-www-form-urlencoded"])
      expect((await req("ann", "PUT", `${T()}/flyer?name=a.png`, PNG, type)).status).toBe(415);
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    const tooBig = await req("ann", "PUT", `${T()}/flyer?name=big.png`, big);
    expect([tooBig.status, tooBig.json.error]).toEqual([413, "That flyer is too big. Keep it under 5 MB."]);
    expect((await state()).flyer).toBeUndefined();

    const r = await req("ann", "PUT", `${T()}/flyer?name=${encodeURIComponent("Harbor Open.png")}`, PNG, "image/png");
    expect(r.json.flyer).toMatchObject({ mime: "image/png", name: "Harbor Open.png", size: PNG.length });
    expect((await state()).flyer.id).toBe(r.json.flyer.id);
  });

  it("serves the flyer to anyone, safely", async () => {
    const { id } = (await state()).flyer;
    const res = await fetch(`${base}/api/files/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
    expect((await fetch(`${base}/api/files/nope`)).status).toBe(404);
  });

  it("replaces the old file when a new flyer goes up, and removes it", async () => {
    const old = (await state()).flyer.id;
    const r = await req("ann", "PUT", `${T()}/flyer?name=flyer.pdf`, PDF, "application/pdf");
    expect(r.json.flyer).toMatchObject({ mime: "application/pdf", name: "flyer.pdf" });
    expect((await fetch(`${base}/api/files/${old}`)).status).toBe(404);
    const pdf = await fetch(`${base}/api/files/${r.json.flyer.id}`);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.headers.get("content-security-policy")).toBe("default-src 'none'; object-src 'self'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    expect(((await req(null, "GET", "/api/discover")).json.events[0] as any).flyer).toMatchObject({ mime: "application/pdf" });

    expect((await req("bob", "DELETE", `${T()}/flyer`, {})).status).toBe(403);
    expect((await req("ann", "DELETE", `${T()}/flyer`, {})).json.ok).toBe(true);
    expect((await state()).flyer).toBeUndefined();
    expect((await fetch(`${base}/api/files/${r.json.flyer.id}`)).status).toBe(404);
  });
});

describe("sponsors", () => {
  it("saves sponsors as text, or with a logo and website", async () => {
    expect((await req("bob", "POST", `${T()}/logos`, PNG)).status).toBe(403);
    expect((await req("ann", "POST", `${T()}/logos`, PDF)).json.error).toBe("Use a JPEG, PNG or WebP image.");
    const tooBig = await req("ann", "POST", `${T()}/logos`, Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]));
    expect(tooBig.json.error).toBe("That logo is too big. Keep it under 1 MB.");
    const logo = (await req("ann", "POST", `${T()}/logos`, JPEG)).json.id as string;

    const r = await req("ann", "PUT", `${T()}/sponsors`, {
      sponsors: [
        { name: "  Paddle   Palace ", url: "paddlepalace.example.com", message: "Ball sponsor", logo },
        { name: "Joe's Tacos", url: "", message: "" },
      ],
    });
    expect(r.json.sponsors).toEqual([
      { id: expect.any(String), name: "Paddle Palace", url: "https://paddlepalace.example.com/", message: "Ball sponsor", logo },
      { id: expect.any(String), name: "Joe's Tacos", url: "", message: "", logo: null },
    ]);
    expect((await state()).sponsors).toHaveLength(2);
    expect((await fetch(`${base}/api/files/${logo}`)).headers.get("content-type")).toBe("image/jpeg");
  });

  it("checks names, web addresses and logos", async () => {
    const put = (sponsors: unknown) => req("ann", "PUT", `${T()}/sponsors`, { sponsors });
    expect((await req("bob", "PUT", `${T()}/sponsors`, { sponsors: [] })).status).toBe(403);
    expect((await put([{ name: " " }])).json.error).toMatch(/Give each sponsor a name/);
    expect((await put([{ name: "X".repeat(61) }])).json.error).toMatch(/under 60/);
    expect((await put([{ name: "Bad", url: "javascript:alert(1)" }])).json.error).toMatch(/isn't a web address/);
    expect((await put([{ name: "Bad", url: "ftp://x.example.com" }])).json.error).toMatch(/isn't a web address/);
    expect((await put([{ name: "Bad", url: "localhost" }])).json.error).toMatch(/isn't a web address/);
    expect((await put([{ name: "Bad", logo: "someone-elses-file" }])).json.error).toBe("That logo has expired. Upload it again.");
    expect((await put(Array.from({ length: 31 }, (_, i) => ({ name: `S${i}` })))).json.error).toBe("Up to 30 sponsors.");
    expect((await state()).sponsors).toHaveLength(2); // nothing changed
  });

  it("drops a logo when its sponsor goes, and clears the list", async () => {
    const [palace, tacos] = (await state()).sponsors;
    const r = await req("ann", "PUT", `${T()}/sponsors`, { sponsors: [tacos, { ...palace, logo: null }] });
    expect(r.json.sponsors.map((s: { name: string }) => s.name)).toEqual(["Joe's Tacos", "Paddle Palace"]);
    expect(r.json.sponsors[1].id).toBe(palace.id); // same sponsor, kept its id
    expect((await fetch(`${base}/api/files/${palace.logo}`)).status).toBe(404);
    expect((await req("ann", "PUT", `${T()}/sponsors`, { sponsors: [] })).json.sponsors).toEqual([]);
    expect((await state()).sponsors).toBeUndefined();
  });

  it("clears unsaved logos after an hour, and everything with the tournament", async () => {
    const stale = (await req("ann", "POST", `${T()}/logos`, PNG)).json.id as string;
    db.prepare("UPDATE uploads SET created_at = created_at - 2 * 3600000 WHERE id = ?").run(stale);
    const fresh = (await req("ann", "POST", `${T()}/logos`, PNG)).json.id as string;
    await req("ann", "PUT", `${T()}/sponsors`, { sponsors: [] });
    const left = (db.prepare("SELECT id FROM uploads WHERE tournament_id = ?").all(tid) as { id: string }[]).map((r) => r.id);
    expect(left).toEqual([fresh]);

    await req("ann", "PUT", `${T()}/flyer?name=f.png`, PNG);
    expect((await req("ann", "DELETE", T(), { confirmName: "Harbor Open" })).json.ok).toBe(true);
    expect((db.prepare("SELECT COUNT(*) AS n FROM uploads").get() as { n: number }).n).toBe(0);
  });
});

describe("new tournaments", () => {
  it("start with every standard bracket unless the director opts out", async () => {
    const divs = async (id: string) => (await req(null, "GET", `/api/tournaments/${id}/registration`)).json.divisions as { name: string }[];
    const full = (await req("ann", "POST", "/api/tournaments", { name: "Full Open", courts: 2, club: "harbor-paddle", address: ADDR, ...DETAILS })).json.tournament.id;
    const all = await divs(full);
    expect(all.length).toBe(STANDARD_BRACKETS.length);
    expect(all[0].name).toBe(STANDARD_BRACKETS[0].name);
    const bare = (await req("ann", "POST", "/api/tournaments", { name: "Bare Open", courts: 2, club: "harbor-paddle", address: ADDR, ...DETAILS, standardBrackets: false })).json.tournament.id;
    expect(await divs(bare)).toEqual([]);
  });
});
