import { formatPhone } from "./sms";
import { leagueGamesForRatings } from "./leagues";
import { Resolver } from "../src/engine/resolve";
import type { TournamentState } from "../src/engine/types";
import type { OrsHistoryEntry, OrsHistoryPage, OrsSummary, OrsTag, PersonRef, PlayerAccounts, PlayerRatings, RatingKind, RatingsMe } from "../src/shared/api";
import { closePeriod, current, isPlacing, newRating, PLACEMENT_MATCHES, rateMatch, reliability, RELIABLE_AT, type MatchExplanation, type RatingState } from "../src/shared/ors";
import { stmt, tx, type DB } from "./db";
import { HttpError, listTournamentVersions, loadTournament } from "./tournaments";

// Ordinal Rating System (ORS) storage. Ratings are always recalculated from
// scratch by replaying every final match in every tournament, oldest first, so
// a corrected score or a newly linked account is reflected everywhere.
//
// Players are rated by account when their tournament player profile is linked
// to one (so results follow them between tournaments); otherwise they get a
// guest rating that lives in that one tournament.

const guestKey = (tid: string, playerId: string) => `g:${tid}:${playerId}`;
const userKey = (userId: string) => `u:${userId}`;

interface RatedMatch {
  tid: string;
  tournament: string;
  event: string;
  matchId: string;
  number: number;
  kind: RatingKind;
  at: number;
  sides: [string[], string[]];
  names: [string[], string[]];
  games: [number, number][];
}

/** A tournament's rated matches, kept while its version and account links stay the same. */
const matchCaches = new WeakMap<DB, Map<string, { stamp: string; matches: RatedMatch[] }>>();

function tournamentMatches(db: DB, tid: string, version: number): RatedMatch[] {
  let cache = matchCaches.get(db);
  if (!cache) matchCaches.set(db, (cache = new Map()));
  const linkRows = stmt(db, "SELECT player_id, user_id FROM player_links WHERE tournament_id = ? AND user_id IS NOT NULL ORDER BY player_id").all(tid) as {
    player_id: string;
    user_id: string;
  }[];
  const stamp = `${version}|${linkRows.map((r) => `${r.player_id}=${r.user_id}`).join(",")}`;
  const hit = cache.get(tid);
  if (hit?.stamp === stamp) return hit.matches;
  const t = loadTournament(db, tid, { keep: false });
  const out: RatedMatch[] = [];
  if (t) {
    const s: TournamentState = t.state;
    const links = new Map(linkRows.map((r) => [r.player_id, r.user_id]));
    // One string per player, shared by all their matches (there can be tens of thousands of matches in memory).
    const keys = new Map<string, string>();
    const key = (pid: string) => {
      let k = keys.get(pid);
      if (!k) keys.set(pid, (k = links.has(pid) ? userKey(links.get(pid)!) : guestKey(tid, pid)));
      return k;
    };
    const r = new Resolver(s);
    // The director turned ratings off for this tournament: none of its matches count.
    for (const v of s.settings.countsForOrs === false ? [] : r.allMatches()) {
      if (v.status !== "final" || !v.result || !v.teamA || !v.teamB || v.teamA === "BYE" || v.teamB === "BYE") continue;
      const ta = s.teams[v.teamA];
      const tb = s.teams[v.teamB];
      if (!ta || !tb || !ta.playerIds.length || ta.playerIds.length !== tb.playerIds.length || ta.playerIds.length > 2) continue;
      // Scores are stored against the teams they were entered for.
      const flip = v.result.teamA !== v.teamA;
      out.push({
        tid,
        tournament: s.name,
        event: s.events.find((e) => e.id === v.def.eventId)?.name ?? "",
        matchId: v.def.id,
        number: v.def.number,
        kind: ta.playerIds.length === 2 ? "doubles" : "singles",
        at: s.finishedAt[v.def.id] ?? v.result.submittedAt,
        sides: [ta.playerIds.map(key), tb.playerIds.map(key)],
        names: [ta.playerIds.map((p) => s.players[p]?.name ?? "Player"), tb.playerIds.map((p) => s.players[p]?.name ?? "Player")],
        games: v.result.games.map(([x, y]) => (flip ? [y, x] : [x, y])),
      });
    }
  }
  cache.set(tid, { stamp, matches: out });
  return out;
}

/** Every final, played match, with players keyed by account where linked. Yields now and then so the server keeps answering. */
function* collectMatches(db: DB): Generator<void, RatedMatch[]> {
  const out: RatedMatch[] = [];
  const live = new Set<string>();
  for (const { id, version } of listTournamentVersions(db)) {
    live.add(id);
    for (const m of tournamentMatches(db, id, version)) out.push(m);
    yield;
  }
  const cache = matchCaches.get(db);
  for (const tid of cache?.keys() ?? []) if (!live.has(tid)) cache!.delete(tid); // deleted tournaments
  // League games, from leagues whose organizers turned ORS on.
  const names = new Map<string, string>();
  const nameOf = (uid: string) => {
    let n = names.get(uid);
    if (n === undefined) names.set(uid, (n = (stmt(db, "SELECT name FROM users WHERE id = ?").get(uid) as { name: string } | undefined)?.name ?? "Player"));
    return n;
  };
  for (const g of leagueGamesForRatings(db))
    out.push({
      tid: `league:${g.leagueId}`,
      tournament: g.league,
      event: `Week ${g.week}, round ${g.round}`,
      matchId: `w${g.week}-r${g.round}-g${g.game}`,
      number: g.round * 100 + g.game,
      kind: g.a.length === 2 ? "doubles" : "singles",
      at: g.at,
      sides: [g.a.map(userKey), g.b.map(userKey)],
      names: [g.a.map(nameOf), g.b.map(nameOf)],
      games: [g.score],
    });
  yield;
  return out.sort((a, b) => a.at - b.at || a.tid.localeCompare(b.tid) || a.number - b.number);
}

type Row = (string | number | null)[];

/** Where a recalculation's rows go: straight into the tables, or compared with what's there. */
interface Sink {
  rating(key: string, row: Row): void;
  /** One match's history rows (one per player in it). */
  match(key: string, rows: Row[]): void;
}

/**
 * A short fingerprint of each row in ors_ratings and ors_history, so a
 * recalculation writes only the rows that changed (a new score moves a few
 * players; rewriting every row ever played each time doesn't scale) and
 * never holds every row in memory at once.
 */
const written = new WeakMap<DB, { ratings: Map<string, number>; history: Map<string, number> }>(); // history: by match

/** 53-bit hash of a string (two 32-bit FNV-style lanes). */
function fingerprint(str: string): number {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822507);
  }
  return (h1 >>> 0) * 2097152 + ((h2 >>> 0) & 0x1fffff);
}

const HISTORY_COLUMNS =
  "player_key, kind, tournament_id, match_id, at, before, after, change, counted, reason, partner, opponents, score, won, tournament, event, my_side, their_side, expected, detail";
const insertRating = (db: DB) =>
  stmt(db, "INSERT OR REPLACE INTO ors_ratings (player_key, kind, rating, deviation, volatility, matches, last_played_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
const insertHistory = (db: DB) => stmt(db, `INSERT INTO ors_history (${HISTORY_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const deleteMatch = (db: DB) => stmt(db, "DELETE FROM ors_history WHERE tournament_id = ? AND match_id = ?");
/** A match's key in the fingerprints: tournament and match id (neither contains a line break). */
const matchKey = (tid: string, matchId: string) => `${tid}\n${matchId}`;

/** Replays every match, oldest first, handing each rating and history row to `sink`. Yields now and then. */
function* replay(db: DB, sink: Sink): Generator<void, number> {
  const seeds = new Map(
    (db.prepare("SELECT id, dupr_doubles, dupr_singles FROM users").all() as { id: string; dupr_doubles: number | null; dupr_singles: number | null }[]).map((u) => [
      userKey(u.id),
      u,
    ]),
  );
  const books: Record<RatingKind, Map<string, RatingState>> = { doubles: new Map(), singles: new Map() };
  const matches = yield* collectMatches(db);
  let n = 0;
  for (const m of matches) {
    if (++n % 1000 === 0) yield;
    const book = books[m.kind];
    const get = (k: string) => {
      if (!book.has(k)) {
        const u = seeds.get(k);
        book.set(k, newRating(m.kind === "doubles" ? u?.dupr_doubles : u?.dupr_singles));
      }
      return book.get(k)!;
    };
    const out = rateMatch({ sideA: m.sides[0], sideB: m.sides[1], games: m.games, at: m.at }, get, (k, r) => book.set(k, r));
    const rows: Row[] = [];
    for (const c of out.changes) {
      const sideIdx = m.sides[0].includes(c.key) ? 0 : 1;
      const mine = m.names[sideIdx];
      const i = m.sides[sideIdx].indexOf(c.key);
      const games = m.games.map(([x, y]) => (sideIdx === 0 ? `${x}–${y}` : `${y}–${x}`)).join(", ");
      const won = m.games.filter(([x, y]) => (sideIdx === 0 ? x > y : y > x)).length > m.games.length / 2;
      const row: (string | number | null)[] = [
        c.key,
        m.kind,
        m.tid,
        m.matchId,
        m.at,
        c.before,
        c.after,
        c.change,
        out.counted ? 1 : 0,
        out.reason ?? null,
        mine.filter((_, j) => j !== i).join(" & ") || null,
        m.names[1 - sideIdx].join(" & "),
        games,
        won ? 1 : 0,
        m.tournament,
        m.event,
        out.sideRating[sideIdx],
        out.sideRating[1 - sideIdx],
        c.why.expected,
        JSON.stringify(c.why),
      ];
      rows.push(row);
    }
    sink.match(matchKey(m.tid, m.matchId), rows);
  }
  for (const kind of ["doubles", "singles"] as const)
    for (const [k, open] of books[kind]) {
      const r = closePeriod(open);
      sink.rating(`${k}|${kind}`, [k, kind, r.rating, r.deviation, r.volatility, r.matches, r.lastPlayedAt]);
    }
  return matches.length;
}

/** Replays every match and rewrites both tables from scratch, all at once. Returns how many matches were rated. */
export function recomputeRatings(db: DB): number {
  const next = { ratings: new Map<string, number>(), history: new Map<string, number>() };
  const insR = insertRating(db);
  const insH = insertHistory(db);
  const count = tx(db, () => {
    db.exec("DELETE FROM ors_history; DELETE FROM ors_ratings;");
    const steps = replay(db, {
      rating: (k, row) => (insR.run(...row), next.ratings.set(k, fingerprint(JSON.stringify(row)))),
      match: (k, rows) => {
        for (const row of rows) insH.run(...row);
        next.history.set(k, fingerprint(JSON.stringify(rows)));
      },
    });
    for (;;) {
      const r = steps.next();
      if (r.done) return r.value;
    }
  });
  written.set(db, next);
  return count;
}

/**
 * Recalculates in slices (the server answers requests in between), then
 * writes only the rows that changed. Falls back to a full rewrite the first
 * time, when there's nothing to compare with.
 */
async function recomputeChanged(db: DB, sliceMs: number): Promise<number> {
  const prev = written.get(db);
  if (!prev) return recomputeRatings(db);
  const next = { ratings: new Map<string, number>(), history: new Map<string, number>() };
  const changedRatings: Row[] = [];
  const changedMatches: { key: string; rows: Row[]; existed: boolean }[] = [];
  const steps = replay(db, {
    rating: (k, row) => {
      const fp = fingerprint(JSON.stringify(row));
      next.ratings.set(k, fp);
      if (prev.ratings.get(k) !== fp) changedRatings.push(row);
    },
    match: (k, rows) => {
      const fp = fingerprint(JSON.stringify(rows));
      next.history.set(k, fp);
      if (prev.history.get(k) !== fp) changedMatches.push({ key: k, rows, existed: prev.history.has(k) });
    },
  });
  let slice = performance.now();
  let count = 0;
  for (;;) {
    const r = steps.next();
    if (r.done) {
      count = r.value;
      break;
    }
    if (performance.now() - slice > sliceMs) {
      await new Promise((res) => setImmediate(res));
      slice = performance.now();
    }
  }
  // Another write may have landed while this ran; it was compared against the same fingerprints, so start again from scratch if so.
  if (written.get(db) !== prev) return recomputeChanged(db, sliceMs);
  const insR = insertRating(db);
  const insH = insertHistory(db);
  const delM = deleteMatch(db);
  const delR = stmt(db, "DELETE FROM ors_ratings WHERE player_key = ? AND kind = ?");
  tx(db, () => {
    for (const row of changedRatings) insR.run(...row);
    for (const k of prev.ratings.keys()) if (!next.ratings.has(k)) delR.run(...(k.split("|") as [string, string]));
    for (const { key, rows, existed } of changedMatches) {
      if (existed) delM.run(...(key.split("\n") as [string, string]));
      for (const row of rows) insH.run(...row);
    }
    for (const k of prev.history.keys()) if (!next.history.has(k)) delM.run(...(k.split("\n") as [string, string]));
  });
  written.set(db, next);
  return count;
}

/**
 * Recalculates shortly after changes, at most once per burst. The work is
 * done in slices with the server answering requests in between, and the
 * busier it is, the longer it waits before the next run (rating gets at most
 * about a fifth of the server's time), so a busy day can't starve live scoring.
 */
export class RatingService {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private nextAllowed = 0;
  constructor(
    private db: DB,
    private delayMs = 2000,
  ) {}
  schedule() {
    if (this.timer) return;
    const wait = Math.max(this.delayMs, this.nextAllowed - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refresh();
    }, wait);
    this.timer.unref?.();
  }
  /** Recalculates now (after any run in progress), without holding up other requests; resolves when the new ratings are stored. */
  refresh(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const run = this.chain.then(async () => {
      const started = performance.now();
      try {
        await recomputeChanged(this.db, 15);
      } catch (e) {
        console.error("rating recalculation failed", e);
      }
      this.nextAllowed = Date.now() + 4 * (performance.now() - started);
    });
    this.chain = run;
    return run;
  }
  /** Recalculates everything right away, blocking (start-up). */
  now() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    recomputeRatings(this.db);
  }
}

// ---- Reading ----

interface RatingRow {
  player_key: string;
  kind: RatingKind;
  rating: number;
  deviation: number;
  volatility: number;
  matches: number;
  last_played_at: number | null;
}

/** Volatility in plain words: how erratic recent results have been. */
function trendOf(volatility: number): OrsSummary["trend"] {
  return volatility >= 0.075 ? "moving" : volatility <= 0.05 ? "steady" : "normal";
}

function summary(row: RatingRow | undefined, now: number): OrsSummary | null {
  if (!row) return null;
  const r = current({ rating: row.rating, deviation: row.deviation, volatility: row.volatility, matches: row.matches, lastPlayedAt: row.last_played_at }, now);
  const rel = reliability(r.deviation);
  return {
    rating: row.rating,
    reliability: rel,
    provisional: rel < RELIABLE_AT,
    matches: row.matches,
    placement: isPlacing(row) ? { played: row.matches, of: PLACEMENT_MATCHES } : null,
    lastPlayedAt: row.last_played_at,
    deviation: Math.round(r.deviation * 1000) / 1000,
    trend: trendOf(row.volatility),
  };
}

export function ratingsForUser(db: DB, userId: string, now = Date.now()): RatingsMe {
  const u = db.prepare("SELECT dupr_id, dupr_doubles, dupr_singles, birth_date, gender, phone FROM users WHERE id = ?").get(userId) as
    | { dupr_id: string | null; dupr_doubles: number | null; dupr_singles: number | null; birth_date: string | null; gender: "male" | "female" | null; phone: string | null }
    | undefined;
  const rows = db.prepare("SELECT * FROM ors_ratings WHERE player_key = ?").all(userKey(userId)) as unknown as RatingRow[];
  const history = db
    .prepare(
      `SELECT kind, tournament_id AS tournamentId, match_id AS matchId, at, before, after, change, counted, reason, partner, opponents, score, won, tournament, event,
              my_side AS mySide, their_side AS theirSide, expected, detail
       FROM ors_history WHERE player_key = ? ORDER BY at DESC, rowid DESC LIMIT 50`,
    )
    .all(userKey(userId)) as unknown as RatingsMe["history"];
  const people = peopleInMatches(db, userKey(userId));
  return {
    dupr: { id: u?.dupr_id ?? null, doubles: u?.dupr_doubles ?? null, singles: u?.dupr_singles ?? null },
    birthDate: u?.birth_date ?? null,
    gender: u?.gender ?? null,
    phone: u?.phone ? formatPhone(u.phone) : null,
    doubles: summary(rows.find((r) => r.kind === "doubles"), now),
    singles: summary(rows.find((r) => r.kind === "singles"), now),
    history: (history as (RatingsMe["history"][number] & { detail: string | null })[]).map(({ detail, ...h }) => ({
      ...h,
      people: people.get(matchKey(h.tournamentId, h.matchId)),
      counted: !!h.counted,
      won: !!h.won,
      why: detail ? (JSON.parse(detail) as MatchExplanation) : null,
    })),
  };
}

/**
 * Every rated match of one kind for the ORS page, oldest first (for the graph).
 * Only the player's own rows: other players' histories stay private.
 */
export function ratingHistoryForUser(db: DB, userId: string, kind: RatingKind, now = Date.now()): OrsHistoryPage {
  const u = db.prepare("SELECT dupr_doubles, dupr_singles FROM users WHERE id = ?").get(userId) as { dupr_doubles: number | null; dupr_singles: number | null } | undefined;
  const row = db.prepare("SELECT * FROM ors_ratings WHERE player_key = ? AND kind = ?").get(userKey(userId), kind) as unknown as RatingRow | undefined;
  const rows = db
    .prepare(
      `SELECT kind, tournament_id AS tournamentId, match_id AS matchId, at, before, after, change, counted, reason, partner, opponents, score, won, tournament, event,
              my_side AS mySide, their_side AS theirSide, expected, json_extract(detail, '$.placement') AS placement
       FROM ors_history WHERE player_key = ? AND kind = ? ORDER BY at ASC, rowid ASC LIMIT 5000`,
    )
    .all(userKey(userId), kind) as unknown as (Omit<OrsHistoryEntry, "why" | "counted" | "won" | "placement"> & { counted: number; won: number; placement: string | null })[];
  const people = peopleInMatches(db, userKey(userId));
  return {
    kind,
    current: summary(row, now),
    startingDupr: (kind === "doubles" ? u?.dupr_doubles : u?.dupr_singles) ?? null,
    matches: rows.map((h) => ({ ...h, people: people.get(matchKey(h.tournamentId, h.matchId)), counted: !!h.counted, won: !!h.won, why: null, placement: h.placement ? JSON.parse(h.placement) : null })),
  };
}

/** The accounts behind a tournament's players, for linking names to profiles. */
export function accountsInTournament(db: DB, tid: string): PlayerAccounts {
  const rows = stmt(db, "SELECT l.player_id, u.id, u.profile_public FROM player_links l JOIN users u ON u.id = l.user_id WHERE l.tournament_id = ?").all(tid) as {
    player_id: string;
    id: string;
    profile_public: number;
  }[];
  return Object.fromEntries(rows.map((r) => [r.player_id, { userId: r.id, isPublic: !!r.profile_public }]));
}

/**
 * Who was in each of a player's rated matches, by match. History rows keep names
 * as text ("Ann & Ben"); everyone else's row for the same match says who they are:
 * an opponent's name is the opponents' text without that opponent's own partner.
 */
function peopleInMatches(db: DB, key: string): Map<string, NonNullable<OrsHistoryEntry["people"]>> {
  const rows = stmt(
    db,
    `SELECT me.tournament_id AS tid, me.match_id AS mid, me.partner AS partner, me.opponents AS opponents, o.player_key AS key, o.opponents AS theirOpponents, o.partner AS theirPartner
     FROM ors_history me JOIN ors_history o ON o.tournament_id = me.tournament_id AND o.match_id = me.match_id AND o.player_key != me.player_key
     WHERE me.player_key = ?`,
  ).all(key) as { tid: string; mid: string; partner: string | null; opponents: string; key: string; theirOpponents: string; theirPartner: string | null }[];
  const out = new Map<string, NonNullable<OrsHistoryEntry["people"]>>();
  for (const r of rows) {
    const at = matchKey(r.tid, r.mid);
    if (!out.has(at)) out.set(at, { partner: null, opponents: [] });
    const m = out.get(at)!;
    const guest = guestKey(r.tid, "");
    const ref: PersonRef = r.key.startsWith("u:") ? { userId: r.key.slice(2) } : { userId: null, playerId: r.key.slice(guest.length), tournamentId: r.tid };
    // Partners share the same opponents.
    if (r.theirOpponents === r.opponents) {
      if (r.partner) m.partner = { ...ref, name: r.partner };
    } else if (!r.theirPartner) m.opponents.push({ ...ref, name: r.opponents });
    else if (r.opponents.endsWith(` & ${r.theirPartner}`)) m.opponents.unshift({ ...ref, name: r.opponents.slice(0, -(r.theirPartner.length + 3)) });
    else m.opponents.push({ ...ref, name: r.opponents.slice(r.theirPartner.length + 3) });
  }
  return out;
}

/**
 * Every player in a tournament with a rating, by player id. A private player's
 * current rating shows like anyone's, but not how it's moving, how many matches
 * they've played or when, except to themselves.
 */
export function ratingsForTournament(db: DB, tid: string, state: TournamentState, viewerId?: string, now = Date.now()): Record<string, PlayerRatings> {
  const links = new Map(
    (db.prepare("SELECT player_id, user_id FROM player_links WHERE tournament_id = ? AND user_id IS NOT NULL").all(tid) as { player_id: string; user_id: string }[]).map(
      (r) => [r.player_id, r.user_id],
    ),
  );
  const keys = Object.keys(state.players).map((pid) => [pid, links.has(pid) ? userKey(links.get(pid)!) : guestKey(tid, pid)] as const);
  const byKey = new Map<string, RatingRow[]>();
  const q = db.prepare("SELECT * FROM ors_ratings WHERE player_key = ?");
  const isPrivate = stmt(db, "SELECT 1 FROM users WHERE id = ? AND profile_public = 0");
  const out: Record<string, PlayerRatings> = {};
  for (const [pid, key] of keys) {
    if (!byKey.has(key)) byKey.set(key, q.all(key) as unknown as RatingRow[]);
    const rows = byKey.get(key)!;
    const account = links.get(pid);
    const quiet = !!account && account !== viewerId && !!isPrivate.get(account);
    // Still placing = not rated yet, for everyone else.
    const placed = (s: OrsSummary | null) => (s && !s.placement ? (quiet ? { ...s, matches: 0, lastPlayedAt: null, trend: "normal" as const } : s) : null);
    const doubles = placed(summary(rows.find((r) => r.kind === "doubles"), now));
    const singles = placed(summary(rows.find((r) => r.kind === "singles"), now));
    if (doubles || singles) out[pid] = { doubles, singles, linked: links.has(pid) };
  }
  return out;
}

/** Validates and saves a player's self-reported DUPR (their ORS starting point). */
export function setDupr(db: DB, userId: string, raw: unknown) {
  const i = (raw ?? {}) as Record<string, unknown>;
  const rating = (v: unknown, label: string): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n) || n < 2 || n > 8) throw new HttpError(400, `${label} DUPR must be between 2.000 and 8.000.`);
    return Math.round(n * 1000) / 1000;
  };
  const id = typeof i.id === "string" ? i.id.trim().toUpperCase() : "";
  if (id && !/^[A-Z0-9]{4,20}$/.test(id)) throw new HttpError(400, "A DUPR ID is letters and numbers only (it's on your DUPR profile).");
  db.prepare("UPDATE users SET dupr_id = ?, dupr_doubles = ?, dupr_singles = ? WHERE id = ?").run(id || null, rating(i.doubles, "Doubles"), rating(i.singles, "Singles"), userId);
}

/**
 * Looks up ratings to show next to names: by account, or by a tournament
 * player profile (linked account if there is one, otherwise the guest rating).
 * null = not rated yet.
 */
export function ratingTags(db: DB, now = Date.now()) {
  const byKey = stmt(db, "SELECT * FROM ors_ratings WHERE player_key = ? AND kind = ?");
  const link = stmt(db, "SELECT user_id FROM player_links WHERE tournament_id = ? AND player_id = ? AND user_id IS NOT NULL");
  const tag = (key: string, kind: RatingKind): OrsTag => {
    const s = summary(byKey.get(key, kind) as RatingRow | undefined, now);
    return s && !s.placement ? { rating: s.rating, provisional: s.provisional } : null; // still placing = NR
  };
  return {
    user: (userId: string | null | undefined, kind: RatingKind): OrsTag => (userId ? tag(userKey(userId), kind) : null),
    player: (tid: string, playerId: string, kind: RatingKind): OrsTag => {
      const l = link.get(tid, playerId) as { user_id: string } | undefined;
      return tag(l ? userKey(l.user_id) : guestKey(tid, playerId), kind);
    },
  };
}
export const kindForTeamSize = (n: number): RatingKind => (n >= 2 ? "doubles" : "singles");
