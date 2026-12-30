import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";

// League flyers and sponsors: only organizers change them, and since leagues are
// private, only players, organizers and people with the invite link see the files.

const PW = "test-password-1";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PDF = Buffer.from("%PDF-1.4\n% test flyer\n");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

let server: Server;
let base: string;
let db: DB;
let code = "";
const jar: Record<string, string> = {};
const lid: string[] = [];

async function req(who: string | null, method: string, path: string, body?: unknown) {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": raw ? "application/octet-stream" : "application/json" } : {}), ...(who && jar[who] ? { cookie: jar[who] } : {}) },
    body: body === undefined ? undefined : raw ? (body as Buffer) : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set && who) jar[who] = set.split(";")[0];
  return { status: res.status, headers: res.headers, json: (await res.json().catch(() => null)) as any };
}

const input = { name: "Tuesday Mixer", venue: "Rec Center", city: "Austin", state: "TX", days: [2], time: "6:30", period: "PM", startsOn: "2099-01-06", weeks: 4, courts: 2, roundsPerNight: 3, gamesTo: 11, maxPlayers: 8 };

beforeAll(async () => {
  db = openDb(":memory:");
  for (const n of ["org", "ann", "bob"]) await createUser(db, `${n}@example.test`, n, PW);
  db.prepare("UPDATE users SET site_role = 'director' WHERE email = 'org@example.test'").run();
  const { app } = createApp(db, { mail: new OutboxMailer(db), limits: { uploadsPerUser: 1000 } });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  for (const n of ["org", "ann", "bob"]) await req(n, "POST", "/api/auth/login", { email: `${n}@example.test`, password: PW });
  await req("guest", "POST", "/api/auth/guest", {});
  for (let i = 0; i < 2; i++) lid.push((await req("org", "POST", "/api/leagues", input)).json.id);
  code = (await req("org", "GET", `/api/leagues/${lid[0]}`)).json.league.inviteCode;
  await req("ann", "POST", `/api/leagues/invite/${code}/join`, {});
});
afterAll(() => server.close());

const L = (i = 0) => `/api/leagues/${lid[i]}`;
const detail = async () => (await req("org", "GET", L())).json.league;
const file = (who: string | null, id: string, invite?: string) => req(who, "GET", `/api/league-files/${id}${invite === undefined ? "" : `?invite=${invite}`}`);
const files = () => (db.prepare("SELECT id FROM league_uploads").all() as { id: string }[]).map((r) => r.id);

describe("league flyer", () => {
  it("only organizers upload one, and only an image or PDF", async () => {
    expect((await req(null, "PUT", `${L()}/flyer?name=a.png`, PNG)).status).toBe(401);
    for (const who of ["ann", "bob"]) expect((await req(who, "PUT", `${L()}/flyer?name=a.png`, PNG)).status).toBe(403);
    expect((await req("org", "PUT", `${L()}/flyer?name=a.png`, SVG)).status).toBe(415);
    expect((await req("org", "PUT", `${L()}/flyer?name=a.png`, Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]))).status).toBe(413);
    expect((await detail()).flyer).toBeNull();
    const r = await req("org", "PUT", `${L()}/flyer?name=Mixer.png`, PNG);
    expect(r.json.flyer).toMatchObject({ mime: "image/png", name: "Mixer.png", size: PNG.length });
    expect((await detail()).flyer).toEqual(r.json.flyer);
  });

  it("shows the file only to players, organizers and people with the invite link", async () => {
    const { id } = (await detail()).flyer;
    for (const who of ["org", "ann"]) expect((await file(who, id)).status).toBe(200);
    expect((await file(null, id, code)).status).toBe(401); // not even browsing as a guest
    for (const who of ["bob", "guest"]) {
      expect((await file(who, id)).status).toBe(404);
      expect((await file(who, id, "")).status).toBe(404);
      expect((await file(who, id, "wrong")).status).toBe(404);
      expect((await file(who, id, code)).status).toBe(200);
    }
    // Not through the public address for tournament files, and never kept by a shared cache.
    expect((await req("org", "GET", `/api/files/${id}`)).status).toBe(404);
    const { headers } = await file("ann", id);
    expect(headers.get("cache-control")).toBe("private, max-age=3600");
    expect(headers.get("content-security-policy")).toContain("sandbox");
    expect((await req("guest", "GET", `/api/leagues/invite/${code}`)).json.invite.flyer.id).toBe(id);
    // The list anyone can see says nothing about it.
    expect(JSON.stringify((await req("bob", "GET", "/api/leagues")).json)).not.toContain(id);
    expect((await req("ann", "GET", "/api/leagues")).json.mine[0].flyer.id).toBe(id);

    // A new invite link shuts out the old one.
    const next = (await req("org", "POST", `${L()}/invite/reset`, {})).json.inviteCode;
    expect((await file("bob", id, code)).status).toBe(404);
    expect((await file("bob", id, next)).status).toBe(200);
    code = next;
  });

  it("replaces and removes the old file", async () => {
    const old = (await detail()).flyer.id;
    const pdf = (await req("org", "PUT", `${L()}/flyer?name=f.pdf`, PDF)).json.flyer;
    expect((await file("org", old)).status).toBe(404);
    expect(files()).toEqual([pdf.id]);
    expect((await req("ann", "DELETE", `${L()}/flyer`, {})).status).toBe(403);
    expect((await req("org", "DELETE", `${L()}/flyer`, {})).json.ok).toBe(true);
    expect((await detail()).flyer).toBeNull();
    expect(files()).toEqual([]);
  });
});

describe("league sponsors", () => {
  it("saves them for organizers, with logos from this league only", async () => {
    expect((await req("ann", "POST", `${L()}/logos`, PNG)).status).toBe(403);
    expect((await req("ann", "PUT", `${L()}/sponsors`, { sponsors: [] })).status).toBe(403);
    expect((await req("org", "POST", `${L()}/logos`, PDF)).status).toBe(415);
    const logo = (await req("org", "POST", `${L()}/logos`, PNG)).json.id as string;
    // Not saved to a sponsor yet, so it's only the organizer's.
    expect([(await file("org", logo)).status, (await file("ann", logo)).status]).toEqual([200, 404]);
    expect((await req("org", "PUT", `${L(1)}/sponsors`, { sponsors: [{ name: "X", logo }] })).json.error).toBe("That logo has expired. Upload it again.");
    expect((await req("org", "PUT", `${L()}/sponsors`, { sponsors: [{ name: "Bad", url: "javascript:alert(1)" }] })).status).toBe(400);

    const r = await req("org", "PUT", `${L()}/sponsors`, { sponsors: [{ name: "Paddle Palace", url: "paddlepalace.example.com", message: "Ball sponsor", logo }, { name: "Joe's Tacos" }] });
    expect(r.json.sponsors).toEqual([
      { id: expect.any(String), name: "Paddle Palace", url: "https://paddlepalace.example.com/", message: "Ball sponsor", logo },
      { id: expect.any(String), name: "Joe's Tacos", url: "", message: "", logo: null },
    ]);
    expect((await req("ann", "GET", L())).json.league.sponsors).toEqual(r.json.sponsors);
    expect((await req("guest", "GET", `/api/leagues/invite/${code}`)).json.invite.sponsors).toEqual(r.json.sponsors);
    expect((await file("ann", logo)).status).toBe(200);
  });

  it("drops logos taken off a sponsor now, and unsaved ones after an hour", async () => {
    const [palace, tacos] = (await detail()).sponsors;
    const stale = (await req("org", "POST", `${L()}/logos`, PNG)).json.id as string;
    db.prepare("UPDATE league_uploads SET created_at = created_at - 2 * 3600000 WHERE id = ?").run(stale);
    const fresh = (await req("org", "POST", `${L()}/logos`, PNG)).json.id as string;
    expect(files().sort()).toEqual([palace.logo, fresh].sort());
    await req("org", "PUT", `${L()}/sponsors`, { sponsors: [tacos] });
    expect(files()).toEqual([fresh]);
  });

  it("editing the league keeps them, and deleting it removes every file", async () => {
    await req("org", "PUT", `${L()}/flyer?name=f.png`, PNG);
    expect((await req("org", "PATCH", L(), { ...input, name: "Renamed" })).json.ok).toBe(true);
    const l = await detail();
    expect([l.name, l.flyer.name, l.sponsors.length]).toEqual(["Renamed", "f.png", 1]);
    expect((await req("org", "DELETE", L(), {})).json.ok).toBe(true);
    expect(files()).toEqual([]);
  });
});
