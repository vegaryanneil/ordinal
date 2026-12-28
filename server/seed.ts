import { randomBytes, randomUUID } from "node:crypto";
import { fromWallClock, timeZoneOf, todayAt } from "../src/shared/timezones";
import { buildDemo } from "../src/demo";
import { DEMO_TOURNAMENT_ID as TOURNAMENT_ID } from "../src/shared/api";
import { createUser, findUserByEmail } from "./auth";
import type { DB } from "./db";
import { addDirector, createTournament, linkPlayer, loadTournament } from "./tournaments";
import type { StaffRole } from "../src/shared/permissions";

// Demo accounts. They're created the first time the server starts with an
// empty database (skip with SEED_DEMO=0). The passwords below are for local
// development only: on a public server, set DEMO_DIRECTOR_PASSWORD and
// DEMO_PLAYER_PASSWORD, or random ones are generated and printed to the log once.
export const DEMO_ACCOUNTS = [
  { email: "director@courtside.test", name: "Demo Director", password: "courtside-director", director: true },
  { email: "isaac@courtside.test", name: "Isaac Ito", password: "courtside-player", playerId: "m9" },
  { email: "omar@courtside.test", name: "Omar Okafor", password: "courtside-player", playerId: "m15" },
] as const;

let resolved: { director: string; player: string } | null = null;
/** Demo passwords for this server: env vars, the dev defaults locally, or random on a public server. */
export function demoPasswords(env: NodeJS.ProcessEnv = process.env) {
  if (resolved) return resolved;
  const random = () => randomBytes(9).toString("base64url");
  const prod = env.NODE_ENV === "production";
  const director = env.DEMO_DIRECTOR_PASSWORD || (prod ? random() : DEMO_ACCOUNTS[0].password);
  const player = env.DEMO_PLAYER_PASSWORD || (prod ? random() : DEMO_ACCOUNTS[1].password);
  if (prod && (!env.DEMO_DIRECTOR_PASSWORD || !env.DEMO_PLAYER_PASSWORD))
    console.log(`Demo logins (shown once; set DEMO_DIRECTOR_PASSWORD / DEMO_PLAYER_PASSWORD to choose them):
  director@courtside.test  ${director}
  isaac@courtside.test, omar@courtside.test (and other demo players)  ${player}`);
  return (resolved = { director, player });
}

// Staff accounts for trying each role. Added on any start where they're missing
// (so existing servers get them too). On a public server their passwords are
// random and printed to the log once, when the account is created.
export const DEMO_STAFF: { email: string; name: string; password: string; siteRole?: "owner"; tournamentRole?: StaffRole }[] = [
  { email: "owner@courtside.test", name: "Demo Owner", password: "courtside-owner", siteRole: "owner" },
  { email: "cohost@courtside.test", name: "Demo Co-Director", password: "courtside-cohost", tournamentRole: "co_director" },
];

export async function seedDemoStaff(db: DB, env: NodeJS.ProcessEnv = process.env) {
  const prod = env.NODE_ENV === "production";
  const created: string[] = [];
  for (const a of DEMO_STAFF) {
    let user: { id: string } | undefined = findUserByEmail(db, a.email);
    // No demo site owner on a public server: an owner can do anything, and its password
    // was printed to the log. Take the role back from one made before this rule.
    if (prod && a.siteRole === "owner") {
      if (user) {
        db.prepare("UPDATE users SET site_role = NULL WHERE id = ? AND site_role = 'owner'").run(user.id);
        db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
      }
      continue;
    }
    if (!user) {
      const pw = prod ? randomBytes(9).toString("base64url") : a.password;
      user = await createUser(db, a.email, a.name, pw);
      if (prod) created.push(`  ${a.email}  ${pw}`);
    }
    const uid = user.id;
    if (a.siteRole) db.prepare("UPDATE users SET site_role = ? WHERE id = ?").run(a.siteRole, uid);
    if (a.tournamentRole && loadTournament(db, TOURNAMENT_ID) && !db.prepare("SELECT 1 FROM tournament_directors WHERE tournament_id = ? AND user_id = ?").get(TOURNAMENT_ID, uid))
      addDirector(db, TOURNAMENT_ID, uid, a.tournamentRole);
  }
  // The demo Tournament Director may create tournaments.
  db.prepare("UPDATE users SET site_role = 'director' WHERE lower(email) = ? AND site_role IS NULL").run(DEMO_ACCOUNTS[0].email);
  if (created.length) console.log(`New demo logins (shown once):\n${created.join("\n")}`);
  // Demo addresses can't receive mail; don't nag them to confirm it.
  db.prepare("UPDATE users SET email_verified_at = ? WHERE email_verified_at IS NULL AND email LIKE '%@courtside.test'").run(Date.now());
  demoPhones(db);
}

/** Made-up (555) numbers for demo accounts: signing up for events needs a phone on file. Never confirmed, so never texted. */
function demoPhones(db: DB) {
  db.prepare("UPDATE users SET phone = printf('+1555%07d', rowid) WHERE phone IS NULL AND email LIKE '%@courtside.test'").run();
}

export async function seedDemo(db: DB) {
  if (loadTournament(db, TOURNAMENT_ID)) return false;
  const state = buildDemo();
  createTournament(db, { ...state, id: TOURNAMENT_ID });
  const pw = demoPasswords();
  for (const a of DEMO_ACCOUNTS) {
    const user = findUserByEmail(db, a.email) ?? (await createUser(db, a.email, a.name, "director" in a ? pw.director : pw.player));
    if ("director" in a) addDirector(db, TOURNAMENT_ID, user.id);
    if ("playerId" in a) linkPlayer(db, TOURNAMENT_ID, a.playerId, user.id);
  }
  return true;
}

// Demo registration for a second day of play: a few divisions with teams in
// various states (paid, waiting on a partner, looking for a partner, full).
// Seeded once; the demo accounts above aren't registered, so you can try it.
const REGISTRANTS = ["Paul Park", "Quinn Quade", "Ravi Rao", "Sara Silva", "Tina Tran", "Uma Ueda", "Vic Vale", "Wes Wu"];

export async function seedRegistration(db: DB) {
  const tid = TOURNAMENT_ID;
  if (db.prepare("SELECT 1 FROM registration_settings WHERE tournament_id = ?").get(tid)) return false;
  const reg = await import("./registration");
  reg.updateSettings(db, tid, { open: true, entryFeeCents: 1000, holdHours: 48, refundUntil: null });
  const rules = { gamesToWin: 1 as const, pointsToWin: 11, winBy: 2 };
  // Day two of the demo is tomorrow; brackets drawn today wait for their start time.
  const zone = timeZoneOf(loadTournament(db, tid)?.state ?? {});
  const tomorrow = todayAt(zone, Date.now() + 86_400_000);
  const at = (h: number, m: number) => fromWallClock(`${tomorrow}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`, zone)!;
  const mens = reg.createDivision(db, tid, {
    name: "Men's Doubles 3.5",
    teamSize: 2,
    feeCents: 3500,
    maxTeams: 8,
    startsAt: "",
    callFrom: at(8, 30),
    format: { format: "pools_se", rules, playoffRules: { ...rules, pointsToWin: 15 }, pools: 2, advancePerPool: 2, thirdPlace: true },
  });
  const mixed = reg.createDivision(db, tid, {
    name: "Mixed Doubles 4.0",
    teamSize: 2,
    feeCents: 3500,
    maxTeams: 2,
    startsAt: "",
    callFrom: at(11, 0),
    format: { format: "de", rules, gfReset: true },
  });
  reg.createDivision(db, tid, {
    name: "Women's Singles Open",
    teamSize: 1,
    feeCents: 2500,
    maxTeams: 8,
    startsAt: "",
    callFrom: at(14, 0),
    format: { format: "rr", rules },
  });

  const users: Record<string, { id: string; email: string; name: string }> = {};
  for (const name of REGISTRANTS) {
    const email = `${name.split(" ")[0].toLowerCase()}@courtside.test`;
    users[name] = findUserByEmail(db, email) ?? (await createUser(db, email, name, demoPasswords().player));
  }
  demoPhones(db);
  const memberIdsOf = (userId: string, division: string) =>
    (
      db
        .prepare("SELECT m.id FROM entry_members m JOIN entries e ON e.id = m.entry_id WHERE m.user_id = ? AND e.division_id = ?")
        .all(userId, division) as { id: string }[]
    ).map((r) => r.id);
  const team = async (division: string, a: string, b: string | null, pay: boolean) => {
    const r = reg.register(db, tid, users[a], { divisionId: division, partnerEmail: b ? users[b].email : undefined, lookingForPartner: !b });
    if (b && r.inviteUrl) reg.acceptInvite(db, users[b], r.inviteUrl.split("/").pop());
    if (pay) for (const n of [a, b]) if (n) for (const m of memberIdsOf(users[n].id, division)) await reg.recordManualPayment(db, tid, m).catch(() => {});
  };
  await team(mens, "Paul Park", "Quinn Quade", true);
  await team(mens, "Sara Silva", "Tina Tran", false);
  await team(mens, "Ravi Rao", null, false);
  await team(mixed, "Uma Ueda", "Vic Vale", true);
  await team(mixed, "Wes Wu", "Tina Tran", true);
  return true;
}

/**
 * Sample tournaments for every section of the tournament list (see src/samples.ts).
 * Each is added once, if missing, so existing servers get them too. Skip with SEED_SAMPLES=0.
 */
export async function seedSamples(db: DB, now = Date.now()) {
  const { buildSamples } = await import("../src/samples");
  const reg = await import("./registration");
  const director = findUserByEmail(db, DEMO_ACCOUNTS[0].email);
  const added: string[] = [];
  for (const sample of buildSamples(now)) {
    const tid = sample.state.id;
    if (loadTournament(db, tid)) continue;
    createTournament(db, sample.state, director?.id ?? null, sample.createdAt);
    if (director) addDirector(db, tid, director.id);
    for (const l of sample.links) {
      const u = findUserByEmail(db, l.email);
      if (u) linkPlayer(db, tid, l.playerId, u.id);
    }
    if (sample.registration) {
      reg.updateSettings(db, tid, { open: true, entryFeeCents: sample.registration.entryFeeCents, holdHours: 72, refundUntil: null });
      const rules = { gamesToWin: 1 as const, pointsToWin: 11, winBy: 2 };
      const divisions = sample.registration.divisions.map((d) =>
        reg.createDivision(db, tid, { ...d, format: d.teamSize === 1 ? { format: "rr", rules } : { format: "de", rules, gfReset: true } }),
      );
      await sampleRegistrations(db, tid, divisions);
    }
    added.push(sample.state.name);
  }
  return added;
}

/** A few teams in each division; in Harbor City, Isaac and Omar are a paid team. */
async function sampleRegistrations(db: DB, tid: string, divisions: string[]) {
  const reg = await import("./registration");
  demoPhones(db);
  const user = (email: string) => findUserByEmail(db, email);
  const team = async (division: string, a: string, b: string | null, pay: boolean) => {
    const ua = user(a);
    const ub = b ? user(b) : null;
    if (!ua || (b && !ub)) return;
    const r = reg.register(db, tid, ua, { divisionId: division, partnerEmail: ub?.email, lookingForPartner: !b });
    if (ub && r.inviteUrl) reg.acceptInvite(db, ub, r.inviteUrl.split("/").pop());
    if (!pay) return;
    for (const u of [ua, ub])
      if (u)
        for (const { id } of db
          .prepare("SELECT m.id FROM entry_members m JOIN entries e ON e.id = m.entry_id WHERE m.user_id = ? AND e.division_id = ?")
          .all(u.id, division) as { id: string }[])
          await reg.recordManualPayment(db, tid, id).catch(() => {});
  };
  const [first, second, third] = divisions;
  if (tid === "harbor-city-championships") {
    await team(first, "isaac@courtside.test", "omar@courtside.test", true);
    await team(first, "paul@courtside.test", "quinn@courtside.test", true);
    await team(first, "ravi@courtside.test", null, false);
    await team(second, "uma@courtside.test", "vic@courtside.test", true);
    if (third) await team(third, "wes@courtside.test", null, true);
  } else {
    await team(first, "sara@courtside.test", "tina@courtside.test", true);
    await team(first, "uma@courtside.test", null, false);
    if (second) await team(second, "wes@courtside.test", "sara@courtside.test", false);
  }
}

/**
 * A demo club hosting the Lakeside sample tournaments: the demo director is its
 * admin and the demo co-director its staff. Added once, if missing.
 */
export function seedDemoClub(db: DB, now = Date.now()) {
  const slug = "lakeside-pickleball-club";
  // Test payouts already set up, so the demo's card checkout works in test mode
  // (a real Stripe setup ignores test accounts and asks the admin to connect one).
  const testPayouts = () =>
    db
      .prepare("UPDATE clubs SET stripe_account_id = 'acct_test_demo', charges_enabled = 1, payouts_enabled = 1, details_submitted = 1 WHERE slug = ? AND stripe_account_id IS NULL")
      .run(slug);
  if (db.prepare("SELECT 1 FROM clubs WHERE slug = ?").get(slug)) {
    testPayouts();
    return false;
  }
  const admin = findUserByEmail(db, DEMO_ACCOUNTS[0].email);
  if (!admin) return false;
  const id = randomUUID();
  db.prepare("INSERT INTO clubs (id, slug, name, color, tagline, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id,
    slug,
    "Lakeside Pickleball Club",
    "#0f766e",
    "Tournaments at Lakeside Rec Center",
    admin.id,
    now,
  );
  db.prepare("INSERT INTO club_members (club_id, user_id, role, roles, added_at) VALUES (?, ?, 'admin', 'director,admin', ?)").run(id, admin.id, now);
  const staff = findUserByEmail(db, "cohost@courtside.test");
  if (staff) db.prepare("INSERT INTO club_members (club_id, user_id, role, roles, added_at) VALUES (?, ?, 'staff', 'co_director', ?)").run(id, staff.id, now);
  db.prepare("UPDATE tournaments SET club_id = ? WHERE id IN ('lakeside-spring-open', 'autumn-invitational') AND club_id IS NULL").run(id);
  testPayouts();
  return true;
}

/**
 * The demo and sample tournaments were made before addresses were required:
 * give any that are missing one its sample address. Returns how many changed.
 */
export async function seedAddresses(db: DB): Promise<number> {
  const { SAMPLE_ADDRESSES } = await import("../src/sampleAddresses");
  const { mutateTournament } = await import("./tournaments");
  let changed = 0;
  for (const [tid, address] of Object.entries(SAMPLE_ADDRESSES)) {
    const t = loadTournament(db, tid);
    if (!t || t.state.address) continue;
    mutateTournament(db, tid, (s) => ({ ...s, address, venue: s.venue || "Camelback Pickleball Park" }));
    changed++;
  }
  return changed;
}

/**
 * Test players at every ORS border (see BORDER_PLAYERS in src/samples.ts), for
 * development. Added once, if missing. They sign in with the demo player password.
 */
export async function seedBorders(db: DB, now = Date.now()) {
  const { BORDER_PLAYERS, BORDER_SHOWCASE_ID, buildBorderShowcase } = await import("../src/samples");
  if (loadTournament(db, BORDER_SHOWCASE_ID)) return false;
  const director = findUserByEmail(db, DEMO_ACCOUNTS[0].email);
  createTournament(db, buildBorderShowcase(now), director?.id ?? null, now - 30 * 86_400_000);
  if (director) addDirector(db, BORDER_SHOWCASE_ID, director.id);
  // One town in each region, so the Top 25 filters have something to show.
  const towns = [["Boulder", "CO"], ["Austin", "TX"], ["Madison", "WI"], ["Portland", "ME"]];
  for (const [i, p] of BORDER_PLAYERS.entries()) {
    const [city, state] = towns[i % towns.length];
    const user = findUserByEmail(db, p.email) ?? (await createUser(db, p.email, p.name, demoPasswords().player));
    db.prepare("UPDATE users SET dupr_singles = ?, city = ?, state = ?, email_verified_at = ? WHERE id = ?").run(p.dupr, city, state, now, user.id);
    linkPlayer(db, BORDER_SHOWCASE_ID, p.playerId, user.id);
  }
  demoPhones(db);
  return true;
}

const DEMO_CLUB = "lakeside-pickleball-club";

/** Accounts on this server that aren't demo accounts (which all end in @courtside.test). */
function realUsersIn(db: DB, tid: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT u.id) AS n FROM users u WHERE u.email NOT LIKE '%@courtside.test' AND u.id IN (
         SELECT m.user_id FROM entry_members m JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id WHERE d.tournament_id = ?
         UNION SELECT user_id FROM orders WHERE tournament_id = ?
         UNION SELECT user_id FROM player_links WHERE tournament_id = ?
         UNION SELECT user_id FROM tournament_directors WHERE tournament_id = ?)`,
    )
    .get(tid, tid, tid, tid) as { n: number };
  return row.n;
}

/**
 * Takes the sample tournaments off a server (set SEED_SAMPLES=0), and the demo
 * club once it hosts nothing and has no real members. The demo tournament stays.
 * A sample that real (non-demo) accounts signed up for is kept and reported,
 * unless evenWithRealUsers says to remove it anyway.
 */
export async function removeSamples(db: DB, opts: { evenWithRealUsers?: boolean } = {}) {
  const { buildSamples } = await import("../src/samples");
  const { purgeTournament } = await import("./tournaments");
  const removed: string[] = [];
  const kept: { name: string; realUsers: number }[] = [];
  for (const { state } of buildSamples()) {
    if (!loadTournament(db, state.id)) continue;
    const realUsers = realUsersIn(db, state.id);
    if (realUsers && !opts.evenWithRealUsers) {
      kept.push({ name: state.name, realUsers });
      continue;
    }
    purgeTournament(db, state.id);
    removed.push(state.name);
  }
  const club = db.prepare("SELECT id FROM clubs WHERE slug = ?").get(DEMO_CLUB) as { id: string } | undefined;
  const busy =
    club &&
    (db.prepare("SELECT 1 FROM tournaments WHERE club_id = ? LIMIT 1").get(club.id) ||
      db.prepare("SELECT 1 FROM club_members m JOIN users u ON u.id = m.user_id WHERE m.club_id = ? AND u.email NOT LIKE '%@courtside.test' LIMIT 1").get(club.id));
  if (club && !busy) {
    db.prepare("DELETE FROM clubs WHERE id = ?").run(club.id); // cascades to members, invites, follows and alerts
    removed.push("Lakeside Pickleball Club (demo club)");
  }
  return { removed, kept };
}
