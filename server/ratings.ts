import { Resolver } from "../src/engine/resolve";
import type { TournamentState } from "../src/engine/types";
import type { OrsSummary, OrsTag, PlayerRatings, RatingKind, RatingsMe } from "../src/shared/api";
import { closePeriod, current, newRating, rateMatch, reliability, RELIABLE_AT, type MatchExplanation, type RatingState } from "../src/shared/ors";
import { tx, type DB } from "./db";
import { HttpError, listTournamentIds, loadTournament } from "./tournaments";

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

/** Every final, played match, with players keyed by account where linked. */
function collectMatches(db: DB): RatedMatch[] {
  const out: RatedMatch[] = [];
  for (const tid of listTournamentIds(db)) {
    const t = loadTournament(db, tid);
    if (!t) continue;
    const s: TournamentState = t.state;
    const links = new Map(
      (db.prepare("SELECT player_id, user_id FROM player_links WHERE tournament_id = ? AND user_id IS NOT NULL").all(tid) as { player_id: string; user_id: string }[]).map(
        (r) => [r.player_id, r.user_id],
      ),
    );
    const key = (pid: string) => (links.has(pid) ? userKey(links.get(pid)!) : guestKey(tid, pid));
    const r = new Resolver(s);
    for (const v of r.allMatches()) {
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
  return out.sort((a, b) => a.at - b.at || a.tid.localeCompare(b.tid) || a.number - b.number);
}

/** Replays every match and stores the results. Returns how many matches were rated. */
export function recomputeRatings(db: DB): number {
  const seeds = new Map(
    (db.prepare("SELECT id, dupr_doubles, dupr_singles FROM users").all() as { id: string; dupr_doubles: number | null; dupr_singles: number | null }[]).map((u) => [
      userKey(u.id),
      u,
    ]),
  );
  const books: Record<RatingKind, Map<string, RatingState>> = { doubles: new Map(), singles: new Map() };
  const history: unknown[][] = [];
  const matches = collectMatches(db);
  for (const m of matches) {
    const book = books[m.kind];
    const get = (k: string) => {
      if (!book.has(k)) {
        const u = seeds.get(k);
        book.set(k, newRating(m.kind === "doubles" ? u?.dupr_doubles : u?.dupr_singles));
      }
      return book.get(k)!;
    };
    const out = rateMatch({ sideA: m.sides[0], sideB: m.sides[1], games: m.games, at: m.at }, get, (k, r) => book.set(k, r));
    for (const c of out.changes) {
      const sideIdx = m.sides[0].includes(c.key) ? 0 : 1;
      const mine = m.names[sideIdx];
      const i = m.sides[sideIdx].indexOf(c.key);
      const games = m.games.map(([x, y]) => (sideIdx === 0 ? `${x}–${y}` : `${y}–${x}`)).join(", ");
      const won = m.games.filter(([x, y]) => (sideIdx === 0 ? x > y : y > x)).length > m.games.length / 2;
      history.push([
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
      ]);
    }
  }
  tx(db, () => {
    db.exec("DELETE FROM ors_history; DELETE FROM ors_ratings;");
    const ins = db.prepare("INSERT INTO ors_ratings (player_key, kind, rating, deviation, volatility, matches, last_played_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const kind of ["doubles", "singles"] as const)
      for (const [k, open] of books[kind]) {
        const r = closePeriod(open);
        ins.run(k, kind, r.rating, r.deviation, r.volatility, r.matches, r.lastPlayedAt);
      }
    const h = db.prepare(
      `INSERT INTO ors_history (player_key, kind, tournament_id, match_id, at, before, after, change, counted, reason, partner, opponents, score, won, tournament, event, my_side, their_side, expected, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of history) h.run(...(row as (string | number | null)[]));
  });
  return matches.length;
}

/** Recalculates shortly after changes, at most once per burst. */
export class RatingService {
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private db: DB,
    private delayMs = 2000,
  ) {}
  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      try {
        recomputeRatings(this.db);
      } catch (e) {
        console.error("rating recalculation failed", e);
      }
    }, this.delayMs);
    this.timer.unref?.();
  }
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
    lastPlayedAt: row.last_played_at,
    deviation: Math.round(r.deviation * 1000) / 1000,
    trend: trendOf(row.volatility),
  };
}

export function ratingsForUser(db: DB, userId: string, now = Date.now()): RatingsMe {
  const u = db.prepare("SELECT dupr_id, dupr_doubles, dupr_singles, birth_date FROM users WHERE id = ?").get(userId) as
    | { dupr_id: string | null; dupr_doubles: number | null; dupr_singles: number | null; birth_date: string | null }
    | undefined;
  const rows = db.prepare("SELECT * FROM ors_ratings WHERE player_key = ?").all(userKey(userId)) as unknown as RatingRow[];
  const history = db
    .prepare(
      `SELECT kind, tournament_id AS tournamentId, match_id AS matchId, at, before, after, change, counted, reason, partner, opponents, score, won, tournament, event,
              my_side AS mySide, their_side AS theirSide, expected, detail
       FROM ors_history WHERE player_key = ? ORDER BY at DESC, rowid DESC LIMIT 50`,
    )
    .all(userKey(userId)) as unknown as RatingsMe["history"];
  return {
    dupr: { id: u?.dupr_id ?? null, doubles: u?.dupr_doubles ?? null, singles: u?.dupr_singles ?? null },
    birthDate: u?.birth_date ?? null,
    doubles: summary(rows.find((r) => r.kind === "doubles"), now),
    singles: summary(rows.find((r) => r.kind === "singles"), now),
    history: (history as (RatingsMe["history"][number] & { detail: string | null })[]).map(({ detail, ...h }) => ({
      ...h,
      counted: !!h.counted,
      won: !!h.won,
      why: detail ? (JSON.parse(detail) as MatchExplanation) : null,
    })),
  };
}

/** Every player in a tournament with a rating, by player id. */
export function ratingsForTournament(db: DB, tid: string, state: TournamentState, now = Date.now()): Record<string, PlayerRatings> {
  const links = new Map(
    (db.prepare("SELECT player_id, user_id FROM player_links WHERE tournament_id = ? AND user_id IS NOT NULL").all(tid) as { player_id: string; user_id: string }[]).map(
      (r) => [r.player_id, r.user_id],
    ),
  );
  const keys = Object.keys(state.players).map((pid) => [pid, links.has(pid) ? userKey(links.get(pid)!) : guestKey(tid, pid)] as const);
  const byKey = new Map<string, RatingRow[]>();
  const q = db.prepare("SELECT * FROM ors_ratings WHERE player_key = ?");
  const out: Record<string, PlayerRatings> = {};
  for (const [pid, key] of keys) {
    if (!byKey.has(key)) byKey.set(key, q.all(key) as unknown as RatingRow[]);
    const rows = byKey.get(key)!;
    const doubles = summary(rows.find((r) => r.kind === "doubles"), now);
    const singles = summary(rows.find((r) => r.kind === "singles"), now);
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
  const byKey = db.prepare("SELECT * FROM ors_ratings WHERE player_key = ? AND kind = ?");
  const link = db.prepare("SELECT user_id FROM player_links WHERE tournament_id = ? AND player_id = ? AND user_id IS NOT NULL");
  const tag = (key: string, kind: RatingKind): OrsTag => {
    const s = summary(byKey.get(key, kind) as RatingRow | undefined, now);
    return s ? { rating: s.rating, provisional: s.provisional } : null;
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
