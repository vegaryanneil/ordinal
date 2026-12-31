import { divisionGenderFromName } from "../src/shared/eligibility";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";

// Loaded via require so test tooling (Vite) doesn't try to bundle the builtin.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

// SQLite via Node's built-in driver (no native packages to install).
//
// Tournament state is stored as one JSON document per tournament with a
// version number. The engine is a set of pure functions over that document,
// so every change is: load -> apply -> settle -> save (in one synchronous
// step, so there are no races). Every action is also appended to audit_log.
// When this outgrows one process, move to Postgres with the same shape
// (jsonb + version column for optimistic locking).

export type DB = DatabaseSyncType;

const statements = new WeakMap<DB, Map<string, ReturnType<DB["prepare"]>>>();
/** A prepared statement, reused across calls (for queries on hot paths). */
export function stmt(db: DB, sql: string): ReturnType<DB["prepare"]> {
  let m = statements.get(db);
  if (!m) statements.set(db, (m = new Map()));
  let st = m.get(sql);
  if (!st) m.set(sql, (st = db.prepare(sql)));
  return st;
}

/** Runs fn in a write transaction (BEGIN IMMEDIATE), rolling back on error. */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

const PUSH_TABLE = `
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT NOT NULL,                        -- push service URL (treat as a secret)
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      tournament_id TEXT NOT NULL,
      players_json TEXT NOT NULL,                    -- followed player ids
      events_json TEXT NOT NULL,                     -- followed bracket ids
      me_player_id TEXT,                             -- signed-in player's own profile, for "You" alerts
      signup_alerts INTEGER NOT NULL DEFAULT 0,      -- 1 = also alert on new sign-ups in followed brackets (opt-in)
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_sent_at INTEGER,
      PRIMARY KEY (endpoint, tournament_id)
    );
    CREATE INDEX IF NOT EXISTS push_by_tournament ON push_subscriptions (tournament_id);
`;

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );

    -- "Continue as a guest": lets someone without an account read the app.
    CREATE TABLE IF NOT EXISTS guest_sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tournaments (
      id TEXT PRIMARY KEY,
      state_json TEXT NOT NULL,
      version INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tournament_directors (
      tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (tournament_id, user_id)
    );

    -- Links a player record in a tournament to a user account. The director
    -- hands each player their claim code; entering it links the account.
    CREATE TABLE IF NOT EXISTS player_links (
      tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL,
      claim_code TEXT NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      PRIMARY KEY (tournament_id, player_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS player_links_code ON player_links (tournament_id, claim_code);
    CREATE UNIQUE INDEX IF NOT EXISTS player_links_user ON player_links (tournament_id, user_id) WHERE user_id IS NOT NULL;

    -- ---- Registration & payments ----
    CREATE TABLE IF NOT EXISTS registration_settings (
      tournament_id TEXT PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE,
      open INTEGER NOT NULL DEFAULT 0,
      entry_fee_cents INTEGER NOT NULL DEFAULT 0,   -- charged once per player per tournament
      currency TEXT NOT NULL DEFAULT 'usd',
      refund_until INTEGER,                          -- ms; NULL = refunds allowed until the bracket is drawn
      hold_hours INTEGER NOT NULL DEFAULT 48,        -- time to pay / find a partner before a spot is released
      offer_hours INTEGER NOT NULL DEFAULT 24        -- time a waitlisted team has to claim an open spot; 0 = give it straight away
    );

    -- A division takes registrations; "drawing" it turns confirmed teams into a bracket (event).
    CREATE TABLE IF NOT EXISTS divisions (
      id TEXT PRIMARY KEY,
      tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      team_size INTEGER NOT NULL,
      fee_cents INTEGER NOT NULL,                    -- per player
      max_teams INTEGER NOT NULL,
      starts_at TEXT NOT NULL DEFAULT '',
      format_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',           -- open | closed | drawn
      event_id TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS entries (
      id TEXT PRIMARY KEY,
      division_id TEXT NOT NULL REFERENCES divisions(id) ON DELETE CASCADE,
      state TEXT NOT NULL,                           -- active | waitlisted | withdrawn
      hold_expires_at INTEGER,                       -- active but unconfirmed entries are released after this
      looking_for_partner INTEGER NOT NULL DEFAULT 0,
      seed INTEGER,
      created_at INTEGER NOT NULL,
      withdrawn_reason TEXT,
      offer_expires_at INTEGER,                      -- waitlisted: an open spot is held for this team until then
      offered_at INTEGER,
      offer_notified_at INTEGER                      -- when the team was emailed/texted about the offer
    );

    CREATE TABLE IF NOT EXISTS entry_members (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      role TEXT NOT NULL,                            -- captain | partner
      user_id TEXT REFERENCES users(id),
      invite_email TEXT,
      invite_token_hash TEXT,
      status TEXT NOT NULL                           -- accepted | invited | open
    );
    CREATE INDEX IF NOT EXISTS entry_members_user ON entry_members (user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS entry_members_token ON entry_members (invite_token_hash) WHERE invite_token_hash IS NOT NULL;

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      tournament_id TEXT NOT NULL,                   -- or 'league:<id>' (see leagueOrders.ts)
      user_id TEXT NOT NULL REFERENCES users(id),
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL,                          -- pending | paid | canceled
      provider TEXT NOT NULL,                        -- stripe | test | manual
      provider_ref TEXT,                             -- e.g. Stripe checkout session id
      payment_ref TEXT,                              -- e.g. Stripe payment intent id (needed for refunds)
      created_at INTEGER NOT NULL,
      paid_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,                            -- entry_fee | division_fee | league_fee | service_fee (Ordinal's)
      member_id TEXT,                                -- entry_members.id (division fees)
      description TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',        -- pending | paid | refunded | void
      refunded_at INTEGER                            -- when it was refunded (ms)
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id TEXT NOT NULL,
      user_id TEXT,
      action_json TEXT NOT NULL,
      ok INTEGER NOT NULL,
      error TEXT,
      at INTEGER NOT NULL
    );

    -- Push notifications for followers. No account: the browser's push
    -- subscription is the identity, and it carries that device's follow list.
    ${PUSH_TABLE}

    -- Small server-wide values, e.g. generated VAPID keys for push.
    -- One-time links sent by email: verify an address, reset a password.
    CREATE TABLE IF NOT EXISTS email_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL,                         -- verify | reset
      email TEXT NOT NULL,                           -- address the link was sent to
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );

    -- Development only: emails are kept here (shown at /dev/mail) instead of being sent.
    CREATE TABLE IF NOT EXISTS email_outbox (
      id TEXT PRIMARY KEY,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      text TEXT NOT NULL,
      html TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sms_outbox (
      id TEXT PRIMARY KEY,
      to_phone TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    -- A phone number waiting to be confirmed with a texted code (one per user).
    CREATE TABLE IF NOT EXISTS phone_codes (
      user_id TEXT PRIMARY KEY,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0
    );
    -- Match notifications already sent, so a change is never announced twice.
    CREATE TABLE IF NOT EXISTS notify_log (
      user_id TEXT NOT NULL,
      tag TEXT NOT NULL,
      channel TEXT NOT NULL,                         -- email | sms
      at INTEGER NOT NULL,
      PRIMARY KEY (user_id, tag, channel)
    );

    -- Ordinal Rating System. Rebuilt from match results (see server/ratings.ts).
    -- player_key is "u:<userId>" for account holders, "g:<tournamentId>:<playerId>" for guests.
    CREATE TABLE IF NOT EXISTS ors_ratings (
      player_key TEXT NOT NULL,
      kind TEXT NOT NULL,                            -- doubles | singles
      rating REAL NOT NULL,
      deviation REAL NOT NULL,
      matches INTEGER NOT NULL,
      last_played_at INTEGER,
      PRIMARY KEY (player_key, kind)
    );
    CREATE TABLE IF NOT EXISTS ors_history (
      player_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      tournament_id TEXT NOT NULL,
      match_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      before REAL NOT NULL,
      after REAL NOT NULL,
      change REAL NOT NULL,
      counted INTEGER NOT NULL,
      reason TEXT,
      partner TEXT,
      opponents TEXT NOT NULL,
      score TEXT NOT NULL,
      won INTEGER NOT NULL,
      tournament TEXT NOT NULL,
      event TEXT NOT NULL,
      my_side REAL NOT NULL,
      their_side REAL NOT NULL,
      expected REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ors_history_player ON ors_history (player_key, at);
    CREATE INDEX IF NOT EXISTS ors_history_match ON ors_history (tournament_id, match_id);

    -- ---- Clubs (organizations) ----
    CREATE TABLE IF NOT EXISTS clubs (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '',
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS club_members (
      club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,                            -- the old single role; "roles" is the one that counts
      added_at INTEGER NOT NULL,
      PRIMARY KEY (club_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS club_members_user ON club_members (user_id);

    CREATE TABLE IF NOT EXISTS club_invites (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      email TEXT NOT NULL,                           -- lower-cased
      role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,               -- sha256 of the link token
      invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      accepted_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS club_invites_email ON club_invites (email);

    -- Players holding up a ready match by not checking in (see server/noShows.ts).
    CREATE TABLE IF NOT EXISTS checkin_waits (
      tournament_id TEXT NOT NULL,
      match_id TEXT NOT NULL,
      player_id TEXT NOT NULL,
      since INTEGER NOT NULL,
      no_show_at INTEGER,                            -- when they crossed the no-show time (and got the last call)
      PRIMARY KEY (tournament_id, match_id, player_id)
    );

    -- The desk's 5-digit code for players checking themselves in: one per tournament per day (see server/selfCheckin.ts).
    CREATE TABLE IF NOT EXISTS checkin_codes (
      tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      day TEXT NOT NULL,                             -- YYYY-MM-DD at the venue
      code TEXT NOT NULL,
      PRIMARY KEY (tournament_id, day)
    );
    -- Players who checked in before their bracket was drawn. Drawing it copies this onto their player record.
    CREATE TABLE IF NOT EXISTS self_checkins (
      tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (tournament_id, user_id, day)
    );

    CREATE TABLE IF NOT EXISTS app_kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  migrate(db);
  return db;
}

/** Small additive migrations for databases created by earlier versions. */
function migrate(db: DB) {
  const cols = (table: string) => new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
  if (!cols("divisions").has("call_from")) db.exec("ALTER TABLE divisions ADD COLUMN call_from INTEGER"); // courts open at (ms)
  if (!cols("tournaments").has("created_by")) {
    db.exec("ALTER TABLE tournaments ADD COLUMN created_by TEXT"); // user who created it (null for the seeded demo)
    db.exec("ALTER TABLE tournaments ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0");
  }
  if (!cols("users").has("site_role")) {
    db.exec("ALTER TABLE users ADD COLUMN site_role TEXT"); // 'owner' | 'director' | null
    // Anyone already directing a tournament keeps the right to create them.
    db.exec("UPDATE users SET site_role = 'director' WHERE id IN (SELECT user_id FROM tournament_directors)");
  }
  // Club members and invites hold any mix of roles (comma-separated; see src/shared/clubs.ts).
  // The old single "role" is still written, so an earlier version of the app keeps working.
  // Rows without "roles" come from before the change: admins ran every club tournament, so
  // they stay Tournament Directors, and "staff" were co-directors.
  for (const t of ["club_members", "club_invites"]) if (!cols(t).has("roles")) db.exec(`ALTER TABLE ${t} ADD COLUMN roles TEXT NOT NULL DEFAULT ''`);
  db.exec(`UPDATE club_members SET roles = CASE role WHEN 'admin' THEN 'director,admin' WHEN 'director' THEN 'director' WHEN 'staff' THEN 'co_director' ELSE 'player' END WHERE roles = ''`);
  // Invites nobody accepted yet can't make a Tournament Director: the site owner approves those now.
  db.exec(`UPDATE club_invites SET roles = CASE role WHEN 'admin' THEN 'admin,co_director' WHEN 'director' THEN 'co_director' WHEN 'staff' THEN 'co_director' ELSE 'player' END WHERE roles = ''`);
  db.exec(`
    -- People asking to become a Tournament Director; the site owner answers (see server/applications.ts).
    CREATE TABLE IF NOT EXISTS director_applications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      club_id TEXT REFERENCES clubs(id) ON DELETE SET NULL, -- an existing club, or null for a new one
      club_name TEXT NOT NULL,
      about TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',        -- pending | approved | declined
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      decided_at INTEGER,
      decided_by TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS director_applications_one_open ON director_applications (user_id) WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS director_applications_status ON director_applications (status, created_at);
  `);

  if (!cols("tournament_directors").has("role"))
    db.exec("ALTER TABLE tournament_directors ADD COLUMN role TEXT NOT NULL DEFAULT 'director'"); // 'director' | 'co_director'
  // One push subscription per device *per tournament* (it used to be one per device).
  const pk = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'push_subscriptions'").get() as { sql: string } | undefined;
  if (pk && /endpoint TEXT PRIMARY KEY/.test(pk.sql))
    tx(db, () => {
      db.exec(`ALTER TABLE push_subscriptions RENAME TO push_subscriptions_old;
        DROP INDEX IF EXISTS push_by_tournament;
        ${PUSH_TABLE}
        INSERT INTO push_subscriptions (endpoint, p256dh, auth, tournament_id, players_json, events_json, me_player_id, created_at, updated_at, last_sent_at)
          SELECT endpoint, p256dh, auth, tournament_id, players_json, events_json, me_player_id, created_at, updated_at, last_sent_at FROM push_subscriptions_old;
        DROP TABLE push_subscriptions_old;`);
    });
  if (!cols("users").has("dupr_id")) {
    // Self-reported DUPR: the player's ORS starting point.
    db.exec("ALTER TABLE users ADD COLUMN dupr_id TEXT");
    db.exec("ALTER TABLE users ADD COLUMN dupr_doubles REAL");
    db.exec("ALTER TABLE users ADD COLUMN dupr_singles REAL");
  }
  if (!cols("ors_ratings").has("volatility")) db.exec("ALTER TABLE ors_ratings ADD COLUMN volatility REAL NOT NULL DEFAULT 0.06"); // Glicko-2 σ
  if (!cols("ors_history").has("detail")) db.exec("ALTER TABLE ors_history ADD COLUMN detail TEXT"); // JSON MatchExplanation
  if (!cols("users").has("phone")) {
    // Match notifications: a confirmed mobile number and what the player opted in to.
    db.exec("ALTER TABLE users ADD COLUMN phone TEXT"); // E.164, confirmed by code
    db.exec("ALTER TABLE users ADD COLUMN notify_email INTEGER NOT NULL DEFAULT 0");
    db.exec("ALTER TABLE users ADD COLUMN notify_sms INTEGER NOT NULL DEFAULT 0");
    db.exec("ALTER TABLE users ADD COLUMN sms_consent_at INTEGER"); // when they agreed to texts
  }
  if (!cols("users").has("phone_verified_at")) {
    // A number given at sign-up isn't confirmed until the player enters the texted code. Numbers saved before this column were all confirmed by code.
    db.exec("ALTER TABLE users ADD COLUMN phone_verified_at INTEGER");
    db.exec("UPDATE users SET phone_verified_at = COALESCE(sms_consent_at, 0) WHERE phone IS NOT NULL");
  }
  if (!cols("users").has("email_verified_at")) db.exec("ALTER TABLE users ADD COLUMN email_verified_at INTEGER"); // ms; null = not confirmed
  if (!cols("tournaments").has("club_id")) db.exec("ALTER TABLE tournaments ADD COLUMN club_id TEXT REFERENCES clubs(id)"); // hosting club, if any
  // The small columns sit after the (large) state document in each row, so
  // reading them means stepping over it. This index holds them on their own:
  // listing tournaments and checking versions never touch the documents.
  db.exec("CREATE INDEX IF NOT EXISTS tournaments_meta ON tournaments (id, version, created_at, club_id)");
  if (!cols("clubs").has("stripe_account_id")) {
    // Stripe Connect: where a club's entry fees go.
    db.exec("ALTER TABLE clubs ADD COLUMN stripe_account_id TEXT");
    db.exec("ALTER TABLE clubs ADD COLUMN charges_enabled INTEGER NOT NULL DEFAULT 0");
    db.exec("ALTER TABLE clubs ADD COLUMN payouts_enabled INTEGER NOT NULL DEFAULT 0");
    db.exec("ALTER TABLE clubs ADD COLUMN details_submitted INTEGER NOT NULL DEFAULT 0");
  }
  if (!cols("orders").has("destination_account")) {
    db.exec("ALTER TABLE orders ADD COLUMN destination_account TEXT"); // the club's Stripe account; null = paid at the desk
    db.exec("ALTER TABLE orders ADD COLUMN platform_fee_cents INTEGER NOT NULL DEFAULT 0"); // Ordinal's service fee, part of amount_cents
  }
  if (!cols("registration_settings").has("offer_hours")) db.exec("ALTER TABLE registration_settings ADD COLUMN offer_hours INTEGER NOT NULL DEFAULT 24");
  if (!cols("entries").has("offer_expires_at")) {
    // Waitlist auto-invites: the next team gets a timed offer for an open spot.
    db.exec("ALTER TABLE entries ADD COLUMN offer_expires_at INTEGER");
    db.exec("ALTER TABLE entries ADD COLUMN offered_at INTEGER");
    db.exec("ALTER TABLE entries ADD COLUMN offer_notified_at INTEGER");
  }
  if (!cols("order_items").has("refunded_at")) db.exec("ALTER TABLE order_items ADD COLUMN refunded_at INTEGER"); // director dashboard: refunds over time
  // Eligibility: skill / age limits per division, and players' dates of birth to check ages.
  if (!cols("divisions").has("eligibility_json")) db.exec("ALTER TABLE divisions ADD COLUMN eligibility_json TEXT");
  // Moneyball: share of division fees paid into a prize pool, and how it's split (see src/shared/prize.ts).
  if (!cols("divisions").has("prize_json")) db.exec("ALTER TABLE divisions ADD COLUMN prize_json TEXT");
  // Player discovery: public profiles, following clubs, and one alert per tournament.
  if (!cols("users").has("profile_public")) db.exec("ALTER TABLE users ADD COLUMN profile_public INTEGER NOT NULL DEFAULT 1");
  db.exec(`
    CREATE TABLE IF NOT EXISTS club_follows (
      club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (club_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS club_follows_user ON club_follows(user_id);
    CREATE TABLE IF NOT EXISTS club_alerts (
      tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,                            -- registration_open
      sent_at INTEGER NOT NULL,
      PRIMARY KEY (tournament_id, kind)
    );
    -- A tournament's flyer and sponsor logos. Kept in the database so they're
    -- backed up with everything else; small (5 MB flyer, 1 MB logo at most).
    CREATE TABLE IF NOT EXISTS uploads (
      id TEXT PRIMARY KEY,
      tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,                            -- flyer | logo
      mime TEXT NOT NULL,
      bytes BLOB NOT NULL,
      size INTEGER NOT NULL,
      created_by TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS uploads_tournament ON uploads(tournament_id, kind);
    -- Profile photos (server/photos.ts): square JPEGs, 500 KB at most. At most one
    -- approved and one other (waiting, or turned down with its image erased) each.
    CREATE TABLE IF NOT EXISTS profile_photos (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      bytes BLOB NOT NULL,
      status TEXT NOT NULL,                          -- pending | approved | rejected
      reason TEXT,                                   -- why it was turned down
      created_at INTEGER NOT NULL,
      decided_by TEXT,
      decided_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS profile_photos_user ON profile_photos(user_id, status);
    CREATE TABLE IF NOT EXISTS photo_reports (
      photo_id TEXT NOT NULL REFERENCES profile_photos(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (photo_id, user_id)
    );
  `);
  if (!cols("users").has("birth_date")) db.exec("ALTER TABLE users ADD COLUMN birth_date TEXT"); // YYYY-MM-DD, self-reported
  if (!cols("users").has("terms_version")) {
    // Which Terms of Service (and Privacy Policy) the person agreed to at sign-up, and when. Null = an account from before sign-up asked.
    db.exec("ALTER TABLE users ADD COLUMN terms_version TEXT");
    db.exec("ALTER TABLE users ADD COLUMN terms_accepted_at INTEGER");
  }
  // Set when the person deleted their account (the row stays, emptied, behind payment records and played results).
  // Where they play, for Find players. Asked at sign-up; older accounts add it themselves.
  if (!cols("users").has("city")) {
    db.exec("ALTER TABLE users ADD COLUMN city TEXT");
    db.exec("ALTER TABLE users ADD COLUMN state TEXT"); // two-letter code
  }
  if (!cols("club_follows").has("unsubscribe_token")) db.exec("ALTER TABLE club_follows ADD COLUMN unsubscribe_token TEXT"); // in the club's emails: stops them without signing in
  if (!cols("users").has("deleted_at")) db.exec("ALTER TABLE users ADD COLUMN deleted_at INTEGER");
  // 'male' | 'female' | null (prefer not to say). Checked against men's and women's divisions.
  if (!cols("users").has("gender")) db.exec("ALTER TABLE users ADD COLUMN gender TEXT");
  // Divisions made before divisions had a gender rule: read it from the name, once.
  if (!db.prepare("SELECT 1 FROM app_kv WHERE key = 'division_gender_v1'").get()) {
    const rows = db.prepare("SELECT id, name, eligibility_json FROM divisions").all() as { id: string; name: string; eligibility_json: string | null }[];
    const save = db.prepare("UPDATE divisions SET eligibility_json = ? WHERE id = ?");
    for (const r of rows) {
      const gender = divisionGenderFromName(r.name);
      const rules = r.eligibility_json ? JSON.parse(r.eligibility_json) : {};
      if (!gender || rules.gender !== undefined) continue;
      save.run(JSON.stringify({ skill: null, age: null, ...rules, gender }), r.id);
    }
    db.prepare("INSERT INTO app_kv (key, value) VALUES ('division_gender_v1', ?)").run(String(Date.now()));
  }
  // Sign-up alerts are opt-in per device.
  if (!cols("push_subscriptions").has("signup_alerts")) db.exec("ALTER TABLE push_subscriptions ADD COLUMN signup_alerts INTEGER NOT NULL DEFAULT 0");
}
