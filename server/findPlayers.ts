import { realPeopleOnly } from "./testPeople";
import { cityState, placeProblem, US_STATES } from "../src/shared/address";
import type { ClubBrand } from "../src/shared/api";
import { closeness, FIND_PLAYERS_MAX, REAL_MATCH, REGIONS, TOP_PLAYERS, type FoundPlayer, type PlayerFilters, type TopPlayer, type TopPlayers } from "../src/shared/findPlayers";
import { byName } from "../src/shared/names";
import { stmt, type DB } from "./db";
import { approvedPhoto } from "./photos";
import { idleDrop, ORS_MIN, PLACEMENT_MATCHES } from "../src/shared/ors";
import { ratingTags } from "./ratings";
import { HttpError } from "./tournaments";

// Finding other players by name, club, city and state. Signed-in people only.
// Someone with a private profile never comes up. Someone we know is under 18
// can be found by name or club, but their city and state stay out of it.

interface Row {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  birth_date: string | null;
}

/** Where someone plays, as other people may see it. */
export function shownPlace(u: Pick<Row, "city" | "state" | "birth_date">, now = Date.now()): { city: string; state: string } | null {
  if (!u.city || !u.state) return null;
  const d = new Date(now);
  const adult = `${d.getUTCFullYear() - 18}${d.toISOString().slice(4, 10)}`;
  return u.birth_date && u.birth_date > adult ? null : { city: u.city, state: u.state };
}

/** City and state from a form: both, or (to take them off) neither. */
export function setPlace(db: DB, userId: string, raw: { city?: unknown; state?: unknown }) {
  if (raw?.city === "" && raw?.state === "") return void db.prepare("UPDATE users SET city = NULL, state = NULL WHERE id = ?").run(userId);
  const problem = placeProblem(raw);
  if (problem) throw new HttpError(400, problem);
  db.prepare("UPDATE users SET city = ?, state = ? WHERE id = ?").run(String(raw.city).trim().replace(/\s+/g, " "), String(raw.state).trim().toUpperCase(), userId);
}

/** Clubs these people belong to, or have signed up to play at (which their profile already shows). */
function clubsOf(db: DB, userIds: string[]): Map<string, ClubBrand[]> {
  const rows = stmt(
    db,
    `WITH who AS (SELECT value AS id FROM json_each(?)), at AS (
       SELECT m.user_id, m.club_id FROM club_members m WHERE m.user_id IN (SELECT id FROM who)
       UNION SELECT l.user_id, t.club_id FROM player_links l JOIN tournaments t ON t.id = l.tournament_id WHERE l.user_id IN (SELECT id FROM who)
       UNION SELECT m.user_id, t.club_id FROM entry_members m JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
         JOIN tournaments t ON t.id = d.tournament_id
         WHERE m.status = 'accepted' AND e.state != 'withdrawn' AND m.user_id IN (SELECT id FROM who)
     )
     SELECT at.user_id AS userId, c.slug, c.name, c.color, c.tagline FROM at JOIN clubs c ON c.id = at.club_id ORDER BY c.name`,
  ).all(JSON.stringify(userIds)) as unknown as (ClubBrand & { userId: string })[];
  const out = new Map<string, ClubBrand[]>();
  for (const { userId, ...club } of rows) out.set(userId, [...(out.get(userId) ?? []), { ...club }]);
  return out;
}

const text = (v: unknown, max = 80) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Everyone who matches every filter given, closest match first. */
export function findPlayers(db: DB, viewerId: string, raw: Partial<Record<keyof PlayerFilters, unknown>>, now = Date.now()): { players: FoundPlayer[]; more: boolean } {
  const by: PlayerFilters = { name: text(raw.name), club: text(raw.club), city: text(raw.city), state: text(raw.state).toUpperCase() };
  // Never the whole list of players.
  if (!by.name && !by.club && !by.city && !by.state) return { players: [], more: false };

  const people = stmt(db, `SELECT u.id, u.name, u.city, u.state, u.birth_date FROM users u WHERE u.profile_public = 1 AND u.deleted_at IS NULL AND ${realPeopleOnly()}`).all() as unknown as Row[];
  let found = people.flatMap((u) => {
    const place = shownPlace(u, now);
    if (by.state && place?.state !== by.state) return [];
    const name = by.name ? closeness(by.name, u.name) : 0;
    const city = by.city ? closeness(by.city, place?.city ?? "") : 0;
    if ((by.name && !name) || (by.city && !city)) return [];
    return [{ u, place, name, city, club: 0 }];
  });
  let clubs: Map<string, ClubBrand[]> | null = null;
  if (by.club) {
    clubs = clubsOf(db, found.map((f) => f.u.id));
    found = found.map((f) => ({ ...f, club: Math.max(0, ...(clubs!.get(f.u.id) ?? []).map((c) => closeness(by.club, c.name))) })).filter((f) => f.club > 0);
  }
  // Guesses at a typo only when nothing really matches: "Toby" doesn't list Tony if there's a Toby.
  for (const k of ["name", "club", "city"] as const) if (found.some((f) => f[k] >= REAL_MATCH)) found = found.filter((f) => f[k] >= REAL_MATCH);
  found.sort((a, b) => b.name - a.name || b.club - a.club || b.city - a.city || byName(a.u.name, b.u.name));

  const top = found.slice(0, FIND_PLAYERS_MAX);
  clubs ??= clubsOf(db, top.map((f) => f.u.id));
  const tags = ratingTags(db, now);
  return {
    players: top.map(({ u, place }) => ({
      id: u.id,
      name: u.name,
      isMe: u.id === viewerId,
      photoId: approvedPhoto(db, u.id),
      ratings: { doubles: tags.user(u.id, "doubles"), singles: tags.user(u.id, "singles") },
      place: place && cityState(place),
      clubs: clubs!.get(u.id) ?? [],
    })),
    more: found.length > top.length,
  };
}

/**
 * The highest-rated players anywhere, in a region or in a state. Same rules as
 * searching: no private profiles, and under-18s only count toward the whole
 * country, since their state stays hidden. People still in placement aren't rated yet.
 */
export function topPlayers(db: DB, viewerId: string, raw: { kind?: unknown; where?: unknown }, now = Date.now()): TopPlayers {
  const kind = raw.kind === "singles" ? "singles" : "doubles";
  const where = text(raw.where);
  const region = Object.hasOwn(REGIONS, where) ? REGIONS[where].states : null;
  const states = !where ? null : (region ?? US_STATES.map(([code]) => code).filter((c) => c === where));
  if (states && !states.length) throw new HttpError(400, "Choose the United States, a region or a state.");
  const rows = stmt(
    db,
    `SELECT u.id, u.name, u.city, u.state, u.birth_date, o.rating, o.last_played_at FROM ors_ratings o JOIN users u ON o.player_key = 'u:' || u.id
     WHERE o.kind = ? AND o.matches >= ? AND u.profile_public = 1 AND u.deleted_at IS NULL AND ${realPeopleOnly()}`,
  ).all(kind, PLACEMENT_MATCHES) as unknown as (Row & { rating: number; last_played_at: number | null })[];
  // Ranked as ratings stand today: a year without a match lowers them.
  for (const u of rows) if (u.last_played_at != null) u.rating = Math.max(ORS_MIN, u.rating - idleDrop((now - u.last_played_at) / 86_400_000));
  rows.sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const tags = ratingTags(db, now);
  const players: TopPlayer[] = [];
  const top: (Row & { rating: number })[] = [];
  for (const u of rows) {
    if (states && !states.includes(shownPlace(u, now)?.state ?? "")) continue;
    top.push(u);
    if (top.length === TOP_PLAYERS) break;
  }
  for (const u of top) {
    const rating = tags.user(u.id, kind);
    if (!rating) continue;
    const place = shownPlace(u, now);
    const last = players.at(-1);
    const same = last && last.rating.rating.toFixed(3) === rating.rating.toFixed(3);
    players.push({ rank: same ? last.rank : players.length + 1, id: u.id, name: u.name, isMe: u.id === viewerId, photoId: approvedPhoto(db, u.id), rating, place: place && cityState(place) });
  }
  return { kind, players };
}
