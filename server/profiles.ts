import { Resolver } from "../src/engine/resolve";
import { BYE, type TournamentState } from "../src/engine/types";
import { achievementsFor, bracketKind, isTripleCrown, medalCounts, type AchievementFacts, type BracketKind, type Place } from "../src/shared/achievements";
import type { HiddenProfile, PlayerProfile, ProfileBracket, ProfileTournament } from "../src/shared/api";
import { shortNames } from "../src/shared/names";
import { clubForTournament } from "./clubs";
import type { DB } from "./db";
import { followedClubs } from "./discovery";
import { shownPlace } from "./findPlayers";
import { approvedPhoto, myPhoto } from "./photos";
import { accountsInTournament, ratingsForUser, ratingTags } from "./ratings";
import { HttpError, linkedPlayerId, loadTournament } from "./tournaments";

// A player's profile across every tournament they've signed up for or played:
// results, medals, ratings and achievements. Built from the tournaments and
// registrations each time, so it's always in step with corrected scores.
//
// Public by default (it only gathers results that are already public on each
// tournament's pages); a player can make it private from their profile, and
// then everyone else gets a short name and the current ratings, nothing they've played.

interface UserRow {
  id: string;
  name: string;
  created_at: number;
  profile_public: number;
  deleted_at: number | null;
  city: string | null;
  state: string | null;
  birth_date: string | null;
}

const tournamentCreated = (db: DB, tid: string) => (db.prepare("SELECT created_at FROM tournaments WHERE id = ?").get(tid) as { created_at: number } | undefined)?.created_at ?? 0;

/** When the player signed up for each tournament: their first registration there, else when they were linked to its player list. */
function signupsByTournament(db: DB, userId: string): Map<string, number> {
  const out = new Map<string, number>();
  const regs = db
    .prepare(
      `SELECT d.tournament_id AS tid, MIN(e.created_at) AS at FROM entry_members m
         JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
       WHERE m.user_id = ? AND m.status = 'accepted' AND e.state != 'withdrawn' GROUP BY d.tournament_id`,
    )
    .all(userId) as { tid: string; at: number }[];
  for (const r of regs) out.set(r.tid, r.at);
  const links = db.prepare("SELECT tournament_id AS tid FROM player_links WHERE user_id = ?").all(userId) as { tid: string }[];
  for (const l of links) if (!out.has(l.tid)) out.set(l.tid, tournamentCreated(db, l.tid));
  return out;
}

/** Brackets one player was in, with their record and medal, plus the facts achievements need. */
function bracketsIn(db: DB, s: TournamentState, playerId: string) {
  const accounts = accountsInTournament(db, s.id);
  const r = new Resolver(s);
  const brackets: ProfileBracket[] = [];
  const wins: number[] = [];
  const medals: { place: Place; at: number; kind: BracketKind }[] = [];
  for (const team of Object.values(s.teams).filter((t) => t.playerIds.includes(playerId))) {
    const ev = s.events.find((e) => e.id === team.eventId);
    if (!ev) continue;
    const kind = bracketKind(team.playerIds.length, ev.name);
    const played = r.eventMatches(ev.id).filter((m) => m.status === "final" && m.teamA && m.teamB && m.teamA !== BYE && m.teamB !== BYE && (m.teamA === team.id || m.teamB === team.id));
    const when = (id: string) => s.finishedAt[id] ?? s.results[id]?.submittedAt ?? 0;
    let w = 0;
    let l = 0;
    for (const m of played) {
      if (m.winner === team.id) {
        w++;
        wins.push(when(m.def.id));
      } else l++;
    }
    const place = r.placements(ev.id).find((p) => p.teamId === team.id)?.place ?? null;
    if (place) {
      const decided = Math.max(0, ...r.eventMatches(ev.id).map((m) => when(m.def.id)));
      medals.push({ place, at: decided, kind });
    }
    brackets.push({
      eventId: ev.id,
      name: ev.name,
      kind,
      partners: team.playerIds.filter((p) => p !== playerId).map((p) => ({ name: s.players[p]?.name ?? "Partner", ...(accounts[p] ? { userId: accounts[p].userId } : { userId: null, playerId: p, tournamentId: s.id }) })),
      wins: w,
      losses: l,
      place,
    });
  }
  return { brackets, wins, medals };
}

/** Divisions this account is registered for in a tournament that haven't been drawn into brackets yet. */
function pendingDivisions(db: DB, tid: string, userId: string): string[] {
  return (
    db
      .prepare(
        `SELECT DISTINCT d.name FROM entry_members m JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
         WHERE d.tournament_id = ? AND m.user_id = ? AND m.status = 'accepted' AND e.state != 'withdrawn' AND d.status != 'drawn' ORDER BY d.created_at`,
      )
      .all(tid, userId) as { name: string }[]
  ).map((r) => r.name);
}

export function buildProfile(db: DB, userId: string, viewerId: string | undefined, now = Date.now()): PlayerProfile {
  const u = db.prepare("SELECT id, name, created_at, profile_public, deleted_at, city, state, birth_date FROM users WHERE id = ?").get(userId) as UserRow | undefined;
  const isMe = !!viewerId && viewerId === userId;
  if (!u || u.deleted_at || (!u.profile_public && !isMe)) throw new HttpError(404, "This player's profile isn't available.");

  const signups = signupsByTournament(db, userId);
  const facts: AchievementFacts = { signups: [...signups.values()], medals: [], wins: [], tripleCrowns: [] };
  const tournaments: ProfileTournament[] = [];
  let losses = 0;

  for (const tid of signups.keys()) {
    const t = loadTournament(db, tid);
    if (!t) continue;
    const s = t.state;
    const pid = linkedPlayerId(db, tid, userId);
    const played = pid ? bracketsIn(db, s, pid) : { brackets: [], wins: [], medals: [] };
    facts.wins.push(...played.wins);
    facts.medals.push(...played.medals);
    losses += played.brackets.reduce((n, b) => n + b.losses, 0);
    const golds = played.medals.filter((m) => m.place === 1);
    if (isTripleCrown(golds.map((m) => m.kind))) facts.tripleCrowns.push({ at: Math.max(...golds.map((m) => m.at)), tournament: s.name });
    const startDate = s.startDate ?? null;
    tournaments.push({
      id: tid,
      name: s.name,
      dates: s.dates,
      startDate,
      club: clubForTournament(db, tid),
      playerId: pid && played.brackets.length ? pid : null,
      brackets: played.brackets,
      registeredFor: pendingDivisions(db, tid, userId),
    });
  }

  // Newest first: by start date when known, else by when they signed up.
  const sortKey = (t: ProfileTournament) => t.startDate ?? new Date(signups.get(t.id) ?? 0).toISOString().slice(0, 10);
  tournaments.sort((a, b) => sortKey(b).localeCompare(sortKey(a)));

  const r = ratingsForUser(db, userId, now);
  return {
    id: u.id,
    name: u.name,
    isMe,
    isPublic: !!u.profile_public,
    memberSince: u.created_at,
    ratings: { doubles: r.doubles, singles: r.singles, linked: true },
    medals: medalCounts(facts.medals),
    stats: { tournaments: signups.size, matches: facts.wins.length + losses, wins: facts.wins.length, losses },
    tournaments,
    achievements: achievementsFor(facts),
    // Which clubs someone follows is theirs to know.
    clubs: isMe ? followedClubs(db, userId) : [],
    place: isMe ? (u.city && u.state ? { city: u.city, state: u.state } : null) : viewerId ? shownPlace(u, now) : null,
    photoId: approvedPhoto(db, userId),
    ...(isMe ? { myPhoto: myPhoto(db, userId) } : {}),
  };
}

/** What this viewer may see: the full profile, or for someone else's private one, who it is and their current ratings. */
export function profileFor(db: DB, userId: string, viewerId: string | undefined): PlayerProfile | HiddenProfile {
  const u = db.prepare("SELECT id, name, profile_public, deleted_at FROM users WHERE id = ?").get(userId) as UserRow | undefined;
  if (u && !u.deleted_at && !u.profile_public && viewerId !== userId) {
    const tags = ratingTags(db);
    return { id: u.id, name: shortNames({ [u.id]: u.name })[u.id], hidden: true, ratings: { doubles: tags.user(u.id, "doubles"), singles: tags.user(u.id, "singles") } };
  }
  return buildProfile(db, userId, viewerId);
}

export function setProfilePublic(db: DB, userId: string, value: unknown) {
  if (typeof value !== "boolean") throw new HttpError(400, "Choose public or private.");
  db.prepare("UPDATE users SET profile_public = ? WHERE id = ?").run(value ? 1 : 0, userId);
}

/** The account behind a tournament's player (for "See full profile"), if it's linked and the profile can be shown. */
export function profileForPlayer(db: DB, tid: string, playerId: string, viewerId: string | undefined) {
  const row = db
    .prepare("SELECT u.id, u.profile_public FROM player_links l JOIN users u ON u.id = l.user_id WHERE l.tournament_id = ? AND l.player_id = ?")
    .get(tid, playerId) as { id: string; profile_public: number } | undefined;
  if (!row || (!row.profile_public && row.id !== viewerId)) return { userId: null, medals: null };
  return { userId: row.id, medals: buildProfile(db, row.id, viewerId).medals };
}
