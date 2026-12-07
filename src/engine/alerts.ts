import { Resolver } from "./resolve";
import type { Id, TournamentState } from "./types";

// What's worth telling someone after a tournament changes, given who and
// what they follow. Used by the web app (in-page alerts) and by the server
// (push notifications), so both say the same thing.

export interface FollowAlert {
  text: string;
  /** Page to open, e.g. "/events/md40?match=9" */
  href: string;
  /** Same tag = same alert; notifications with a tag replace each other instead of stacking. */
  tag: string;
}

export interface Watch {
  players: Iterable<Id>;
  events: Iterable<Id>;
  /** The viewer's own player profile, if signed in: alerts say "You". */
  me?: Id | null;
}

export function followAlerts(before: TournamentState, after: TournamentState, watch: Watch): FollowAlert[] {
  const players = new Set(watch.players);
  if (watch.me) players.add(watch.me);
  const events = new Set(watch.events);
  if (!players.size && !events.size) return [];

  const s = after;
  const r = new Resolver(after);
  const rBefore = new Resolver(before);
  const out: FollowAlert[] = [];
  const eventName = (id: Id) => s.events.find((e) => e.id === id)?.name ?? "";

  // The followed side of a match: "You", a player's name, or the team's name if both players are followed.
  const followedSide = (teamIds: (Id | null | undefined)[]) => {
    for (const t of teamIds) {
      const team = t ? s.teams[t] : undefined;
      const hits = team?.playerIds.filter((p) => players.has(p)) ?? [];
      if (!team || !hits.length) continue;
      if (watch.me && hits.includes(watch.me)) return { teamId: team.id, label: "You", plural: true };
      const label = hits.length > 1 ? team.name : (s.players[hits[0]]?.name ?? "A player");
      return { teamId: team.id, label, plural: hits.length > 1 };
    }
    return null;
  };
  const eventHadStarted = (eventId: Id) =>
    Object.keys(before.assignments).some((m) => before.matches[m]?.eventId === eventId) ||
    rBefore.eventMatches(eventId).some((v) => v.status === "final");

  // Called to a court
  const started = new Set<Id>();
  for (const a of Object.values(s.assignments)) {
    if (before.assignments[a.matchId]) continue;
    const v = r.view(a.matchId);
    const court = s.courts.find((c) => c.id === a.courtId)?.name ?? "a court";
    const href = `/events/${v.def.eventId}?match=${v.def.number}`;
    const side = followedSide([v.teamA, v.teamB]);
    if (side) out.push({ text: `${side.label} ${side.plural ? "are" : "is"} up on ${court} · ${eventName(v.def.eventId)} #${v.def.number}`, href, tag: `court-${a.matchId}` });
    else if (events.has(v.def.eventId) && !started.has(v.def.eventId) && !eventHadStarted(v.def.eventId)) {
      started.add(v.def.eventId);
      out.push({ text: `${eventName(v.def.eventId)} has started (#${v.def.number} on ${court})`, href, tag: `start-${v.def.eventId}` });
    }
  }

  // Results for followed players, from their side
  for (const [matchId, res] of Object.entries(s.results)) {
    if (res.status !== "final" || before.results[matchId]?.status === "final") continue;
    const v = r.view(matchId);
    if (v.status !== "final" || !v.winner) continue;
    const side = followedSide([v.teamA, v.teamB]);
    if (!side) continue;
    const won = side.teamId === v.winner;
    const opponent = side.teamId === v.teamA ? v.teamB : v.teamA;
    const score = res.games.map(([a, b]) => (side.teamId === v.teamA ? `${a}–${b}` : `${b}–${a}`)).join(", ");
    out.push({
      text: `${side.label} ${won ? "won" : "lost"} ${score} vs ${(opponent && s.teams[opponent]?.name) ?? "opponent"} · ${eventName(v.def.eventId)} #${v.def.number}`,
      href: `/events/${v.def.eventId}?match=${v.def.number}`,
      tag: `final-${matchId}`,
    });
  }

  // Followed brackets that just finished
  for (const id of events) {
    if (!s.events.some((e) => e.id === id)) continue;
    const gold = r.placements(id).find((p) => p.place === 1);
    if (gold && !rBefore.placements(id).some((p) => p.place === 1))
      out.push({ text: `${eventName(id)}: ${s.teams[gold.teamId]?.name} won gold`, href: `/events/${id}`, tag: `gold-${id}` });
  }
  return out;
}
