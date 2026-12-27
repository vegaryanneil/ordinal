import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteAccount } from "./accountDeletion";
import { createApp } from "./app";
import { createUser } from "./auth";
import { openDb, type DB } from "./db";
import { OutboxMailer } from "./mail";
import { cleanJpeg } from "./photos";

const PW = "correct horse battery";
const seg = (marker: number, body: Buffer) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
/** The bones of a JPEG: enough structure for the checks, `tag` makes each one different. */
const jpeg = (o: { w?: number; h?: number; extra?: Buffer[]; tail?: Buffer; tag?: number } = {}) => {
  const { w = 512, h = 512, extra = [], tail = Buffer.alloc(0), tag = 1 } = o;
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from("JFIF\0")),
    ...extra,
    seg(0xc0, Buffer.from([8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0])),
    seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([tag, 0xff, 0x00, 7, 0xff, 0xd0, 9]),
    Buffer.from([0xff, 0xd9]),
    tail,
  ]);
};

describe("cleanJpeg", () => {
  it("drops location, comments and anything after the picture", () => {
    const dirty = jpeg({ extra: [seg(0xe1, Buffer.from("Exif GPS 37.77,-122.41")), seg(0xfe, Buffer.from("a comment"))], tail: Buffer.from("<script>hidden</script>") });
    expect(cleanJpeg(dirty)).toEqual(jpeg());
  });
  it("turns away other files, broken ones, and photos that aren't square or are too big", () => {
    for (const b of [Buffer.from("<svg/>"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), jpeg().subarray(0, 30), Buffer.from([0xff, 0xd8, 0xff, 0xd9])]) expect(() => cleanJpeg(b)).toThrow(/couldn't be read/);
    expect(() => cleanJpeg(jpeg({ w: 512, h: 300 }))).toThrow(/square/);
    expect(() => cleanJpeg(jpeg({ w: 5000, h: 5000 }))).toThrow(/square/);
  });
});

describe("profile photos", () => {
  let db: DB;
  let server: Server;
  let base: string;
  const ids: Record<string, string> = {};
  const cookies: Record<string, string> = {};
  const req = async (who: string | null, method: string, path: string, body?: unknown) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(base + path, {
      method,
      headers: { ...(method === "GET" ? {} : { "content-type": raw ? "image/jpeg" : "application/json" }), ...(who ? { cookie: cookies[who] } : {}) },
      body: method === "GET" ? undefined : raw ? new Uint8Array(body) : JSON.stringify(body ?? {}),
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, bytes, json: res.headers.get("content-type")?.includes("json") ? JSON.parse(bytes.toString()) : null };
  };
  const put = (who: string | null, b: Buffer) => req(who, "PUT", "/api/profiles/me/photo", b);
  const shown = async (who: string | null) => (await req(who, "GET", `/api/profiles/${ids.ann}`)).json.profile.photoId;
  const mine = async () => (await req("ann", "GET", "/api/profiles/me")).json.profile.myPhoto;
  const queue = async () => (await req("boss", "GET", "/api/admin/photos")).json.photos;
  const mails = () => (db.prepare("SELECT COUNT(*) AS n FROM email_outbox WHERE subject LIKE '%profile photo%'").get() as { n: number }).n;

  beforeAll(async () => {
    db = openDb(":memory:");
    const { app } = createApp(db, { requireAccount: false, mail: new OutboxMailer(db) });
    server = createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
    for (const n of ["ann", "bob", "boss"]) {
      ids[n] = (await createUser(db, `${n}@example.test`, n, PW)).id;
      const res = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${n}@example.test`, password: PW }) });
      cookies[n] = res.headers.get("set-cookie")!.split(";")[0];
    }
    db.prepare("UPDATE users SET email_verified_at = 1, site_role = CASE WHEN id = ? THEN 'owner' ELSE NULL END").run(ids.boss);
  });
  afterAll(() => server.close());

  it("shows a new photo to nobody but its player and the owner until it's approved", async () => {
    expect((await put(null, jpeg())).status).toBe(401);
    expect((await put("ann", Buffer.from("not a photo"))).status).toBe(415);
    expect((await put("ann", Buffer.alloc(600 * 1024, 1))).status).toBe(413);
    expect((await put("ann", jpeg({ tag: 1 }))).status).toBe(200);
    const id = (await mine()).pendingId as string;
    expect(await shown("bob")).toBeNull();
    for (const [who, status] of [["ann", 200], ["boss", 200], ["bob", 404], [null, 404]] as const) expect((await req(who, "GET", `/api/photos/${id}`)).status, String(who)).toBe(status);
    expect((await req("boss", "GET", "/api/me")).json.photosWaiting).toBe(1);
    expect((await req("bob", "GET", "/api/me")).json.photosWaiting).toBeUndefined();
    expect(mails()).toBe(1);

    for (const who of ["ann", "bob", null]) {
      expect((await req(who, "GET", "/api/admin/photos")).status).toBeGreaterThanOrEqual(401);
      expect((await req(who, "POST", `/api/admin/photos/${id}`, { approve: true })).status).toBeGreaterThanOrEqual(401);
    }
    expect((await req("boss", "POST", `/api/admin/photos/${id}`, {})).status).toBe(400);
    expect((await req("boss", "POST", `/api/admin/photos/${id}`, { approve: true })).json.photos).toEqual([]);
    expect(await shown("bob")).toBe(id);
    const seen = await req("bob", "GET", `/api/photos/${id}`);
    expect(seen.bytes).toEqual(jpeg({ tag: 1 }));
    expect(seen.headers.get("content-type")).toBe("image/jpeg");
    expect(seen.headers.get("cache-control")).toMatch(/no-store/);
  });

  it("keeps the approved photo up while a new one waits, and approves only the photo that was looked at", async () => {
    const first = await shown("bob");
    await put("ann", jpeg({ tag: 2 }));
    const looked = (await queue())[0].id;
    await put("ann", jpeg({ tag: 3 })); // swapped after the owner opened the list
    expect((await req("boss", "POST", `/api/admin/photos/${looked}`, { approve: true })).status).toBe(404);
    expect(await shown("bob")).toBe(first);
    const id = (await queue())[0].id;
    expect((await req("boss", "POST", `/api/admin/photos/${id}`, { approve: false })).status).toBe(400); // needs a reason
    await req("boss", "POST", `/api/admin/photos/${id}`, { approve: false, reason: "sexual" });
    expect(await mine()).toEqual({ pendingId: null, rejected: "sexual" });
    expect((db.prepare("SELECT length(bytes) AS n FROM profile_photos WHERE id = ?").get(id) as { n: number }).n).toBe(0);
    expect((await req("ann", "DELETE", "/api/profiles/me/photo", { dismiss: true })).json.profile.myPhoto.rejected).toBeNull();
    expect(await shown("bob")).toBe(first);
    expect((await req("ann", "GET", `/api/photos/${id}`)).status).toBe(404);
  });

  it("puts a reported photo back in front of the owner", async () => {
    const id = await shown("bob");
    expect((await req(null, "POST", `/api/photos/${id}/report`, { reason: "sexual" })).status).toBe(401);
    expect((await req("ann", "POST", `/api/photos/${id}/report`, { reason: "sexual" })).status).toBe(400);
    expect((await req("bob", "POST", `/api/photos/${id}/report`, { reason: "toString" })).status).toBe(400);
    expect((await req("bob", "POST", `/api/photos/${id}/report`, { reason: "sexual" })).status).toBe(200);
    expect(await queue()).toMatchObject([{ id, kind: "reported", reports: [{ reason: "sexual", count: 1 }] }]);
    await req("boss", "POST", `/api/admin/photos/${id}`, { approve: true });
    expect([await queue(), await shown("bob")]).toEqual([[], id]);
    await req("bob", "POST", `/api/photos/${id}/report`, { reason: "hate" });
    await req("boss", "POST", `/api/admin/photos/${id}`, { approve: false, reason: "hate" });
    expect(await shown("bob")).toBeNull();
    expect((await req("bob", "GET", `/api/photos/${id}`)).status).toBe(404);
  });

  it("hides the photo with a private profile, and erases it when removed or the account goes", async () => {
    await put("ann", jpeg({ tag: 4 }));
    const id = (await queue())[0].id;
    await req("boss", "POST", `/api/admin/photos/${id}`, { approve: true });
    await req("ann", "PUT", "/api/profiles/me", { public: false });
    expect((await req("bob", "GET", `/api/profiles/${ids.ann}`)).json.profile).not.toHaveProperty("photoId");
    expect((await req("bob", "GET", `/api/photos/${id}`)).status).toBe(404);
    expect((await req("ann", "GET", `/api/photos/${id}`)).status).toBe(200);
    expect((await req("ann", "DELETE", "/api/profiles/me/photo")).json.profile).toMatchObject({ photoId: null, myPhoto: { pendingId: null, rejected: null } });
    await put("ann", jpeg({ tag: 5 }));
    deleteAccount(db, ids.ann);
    expect(db.prepare("SELECT COUNT(*) AS n FROM profile_photos").get()).toEqual({ n: 0 });
  });
});
