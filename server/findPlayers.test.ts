import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeness } from "../src/shared/findPlayers";
import { deleteAccount } from "./accountDeletion";
import { createApp } from "./app";
import { createUser } from "./auth";
import { addClubRoles, insertClub } from "./clubs";
import { openDb, type DB } from "./db";
import { findPlayers, setPlace } from "./findPlayers";

const PW = "correct horse battery";
const ranked = (q: string, names: string[]) => names.map((n) => ({ n, s: closeness(q, n) })).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.n);

describe("matching a name", () => {
  it("finds Tony Oh from any part of his name, in any order", () => {
    for (const q of ["To", "Oh", "T", "t", "o", "tony", "TONY OH", "oh tony", "Tony O", "ony", "tonyoh", " oh, tony "]) expect(closeness(q, "Tony Oh"), q).toBeGreaterThan(0);
    for (const q of ["", "  ", "?", "Tina", "Oh Oh", "Tony Ohara", "Tony Oh Smith", "x"]) expect(closeness(q, "Tony Oh"), q).toBe(0);
  });
  it("puts the closest first", () => {
    expect(ranked("oh", ["John Smith", "Ohara Lee", "Tony Oh"])).toEqual(["Tony Oh", "Ohara Lee", "John Smith"]);
    expect(ranked("tony", ["Antony Lee", "Tony Oh", "Tonya Reed", "Tony Montgomery"])).toEqual(["Tony Oh", "Tony Montgomery", "Tonya Reed", "Antony Lee"]);
    expect(ranked("t", ["Matt Lee", "Sam Tran", "Tony Oh"])).toEqual(["Tony Oh", "Sam Tran"]);
  });
  it("forgives accents, punctuation and one slip", () => {
    for (const [q, n] of [["jose", "José Peña"], ["obrien", "Kim O'Brien"], ["smith", "Ann Smith-Jones"], ["Micheal", "Michael Chen"], ["Jonh", "John Park"], ["Alexandr", "Alexander Kim"]]) expect(closeness(q, n), q).toBeGreaterThan(0);
    expect(closeness("Tomy", "Tony Oh")).toBeLessThan(closeness("Ton", "Tony Oh"));
  });
});

describe("finding players", () => {
  let db: DB;
  let server: Server;
  let base: string;
  const ids: Record<string, string> = {};
  const add = async (key: string, name: string, city = "", state = "") => {
    ids[key] = (await createUser(db, `${key}@example.test`, name, PW)).id;
    if (city) setPlace(db, ids[key], { city, state });
  };
  const find = (by: Record<string, unknown>) => findPlayers(db, ids.ann, by).players.map((p) => p.name);
  const req = async (method: string, path: string, body?: unknown, cookie = "") => {
    const res = await fetch(base + path, { method, headers: { ...(method === "GET" ? {} : { "content-type": "application/json" }), cookie }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
    return { status: res.status, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "", json: await res.json() };
  };

  beforeAll(async () => {
    db = openDb(":memory:");
    await add("tony", "Tony Oh", "Austin", "TX");
    await add("tonya", "Tonya Reed", "Dallas", "TX");
    await add("ann", "Ann Park", "austin", "TX");
    await add("bo", "Bo Ohara", "Portland", "ME");
    await add("cy", "Cy Tran", "Portland", "OR");
    await add("none", "Tom Nowhere");
    await add("private", "Tori Hidden", "Austin", "TX");
    db.prepare("UPDATE users SET profile_public = 0 WHERE id = ?").run(ids.private);
    await add("teen", "Toby Young", "Austin", "TX");
    db.prepare("UPDATE users SET birth_date = ? WHERE id = ?").run(`${new Date().getUTCFullYear() - 15}-01-01`, ids.teen);
    insertClub(db, ids.cy, { name: "Lakeside Pickleball Club", color: "#2f47c9" });
    insertClub(db, ids.bo, { name: "Harbor Paddle Club", color: "#2f47c9" });
    addClubRoles(db, (db.prepare("SELECT id FROM clubs WHERE name LIKE 'Lakeside%'").get() as { id: string }).id, ids.tony, ["player"]);
    server = createServer(createApp(db, { requireAccount: true }).app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it("uses any filter alone or together", () => {
    expect(find({ name: "to" })).toEqual(["Tony Oh", "Toby Young", "Tonya Reed", "Tom Nowhere"].sort((a, b) => closeness("to", b) - closeness("to", a) || a.localeCompare(b)));
    expect(find({ name: "toby" })).toEqual(["Toby Young"]);
    expect(find({ name: "tobi" })).toEqual(["Toby Young"]); // a typo still gets there
    expect(find({ name: "oh" })).toEqual(["Tony Oh", "Bo Ohara"]);
    expect(find({ city: "AUSTIN" })).toEqual(["Ann Park", "Tony Oh"]);
    expect(find({ city: "port" })).toEqual(["Bo Ohara", "Cy Tran"]);
    expect(find({ city: "portland", state: "or" })).toEqual(["Cy Tran"]);
    expect(find({ state: "TX" })).toEqual(["Ann Park", "Tony Oh", "Tonya Reed"]);
    expect(find({ club: "lake" })).toEqual(["Cy Tran", "Tony Oh"]);
    expect(find({ club: "lakeside", state: "TX" })).toEqual(["Tony Oh"]);
    expect(find({ name: "t", club: "lake", city: "aus", state: "TX" })).toEqual(["Tony Oh"]);
    expect(find({ name: "tony", club: "harbor" })).toEqual([]);
  });

  it("never lists everyone, private profiles, or where a minor lives", () => {
    for (const by of [{}, { name: " " }, { name: ["to"] }, { state: "" }]) expect(find(by)).toEqual([]);
    for (const by of [{ name: "Tori" }, { name: "Hidden" }, { city: "Austin" }]) expect(find(by)).not.toContain("Tori Hidden");
    expect(findPlayers(db, ids.ann, { name: "Toby" }).players).toMatchObject([{ name: "Toby Young", place: null }]);
    const [tony] = findPlayers(db, ids.ann, { name: "Tony Oh" }).players;
    expect(tony).toEqual({ id: ids.tony, name: "Tony Oh", isMe: false, photoId: null, ratings: { doubles: null, singles: null }, place: "Austin, TX", clubs: [expect.objectContaining({ name: "Lakeside Pickleball Club" })] });
  });

  it("asks for a city and state at sign-up, and only signed-in people can search or see them", async () => {
    const account = { email: "new@example.test", name: "Newt New", password: PW, acceptTerms: true };
    for (const bad of [{}, { city: "Austin" }, { state: "TX" }, { city: "Austin", state: "ZZ" }, { city: "123", state: "TX" }, { city: ["a"], state: "TX" }]) expect((await req("POST", "/api/auth/signup", { ...account, ...bad })).status).toBe(400);
    const { cookie } = await req("POST", "/api/auth/signup", { ...account, city: "  San   Marcos ", state: "tx" });
    expect((await req("GET", "/api/players?name=newt", undefined, cookie)).json.players).toMatchObject([{ name: "Newt New", place: "San Marcos, TX", isMe: true }]);

    const guest = (await req("POST", "/api/auth/guest")).cookie;
    for (const c of ["", guest]) for (const path of ["/api/players?name=tony", "/api/players/top"]) expect((await req("GET", path, undefined, c)).status).toBe(401);
    expect((await req("GET", `/api/profiles/${ids.tony}`, undefined, guest)).json.profile.place).toBeNull();
    expect((await req("GET", `/api/profiles/${ids.tony}`, undefined, cookie)).json.profile.place).toEqual({ city: "Austin", state: "TX" });
    expect((await req("GET", `/api/profiles/${ids.teen}`, undefined, cookie)).json.profile.place).toBeNull();
    expect((await req("GET", `/api/profiles/${ids.private}`, undefined, cookie)).json.profile).not.toHaveProperty("place");

    expect((await req("PUT", "/api/profiles/me/place", { city: "Waco", state: "" }, cookie)).status).toBe(400);
    expect((await req("PUT", "/api/profiles/me/place", { city: "", state: "" }, cookie)).json.profile.place).toBeNull();
    expect((await req("GET", "/api/players?city=marcos", undefined, cookie)).json.players).toEqual([]);
  });

  it("forgets the place when the account is deleted", () => {
    deleteAccount(db, ids.tonya);
    expect(db.prepare("SELECT city, state FROM users WHERE id = ?").get(ids.tonya)).toEqual({ city: null, state: null });
    expect(find({ name: "reed" })).toEqual([]);
  });
});
