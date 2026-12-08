import { checkInWaits, noShowMinutes } from "../src/engine/checkin";
import { Resolver } from "../src/engine/resolve";
import type { Id, TournamentState } from "../src/engine/types";
import type { CheckInWaitInfo } from "../src/shared/api";
import type { DB } from "./db";
import type { MatchNotice } from "./matchNotify";

// No-shows: with check-in required, a ready match whose players haven't
// checked in is skipped by the dispatcher. This tracks how long each player
// has held their match up, so the desk can see who's missing, and says when
// to nudge them: once when the match is first waiting on them, and a last
// call when they pass the tournament's no-show time.

export interface NoShowNudge {
  playerId: Id;
  notice: MatchNotice;
}

type Row = { match_id: string; player_id: string; since: number; no_show_at: number | null };

/** Updates the waits for a tournament and returns the reminders to send now. */
export function trackNoShows(db: DB, tid: string, s: TournamentState, now: number): NoShowNudge[] {
  const current = checkInWaits(s, now).flatMap((w) => w.playerIds.map((p) => ({ matchId: w.matchId, playerId: p })));
  const rows = db.prepare("SELECT match_id, player_id, since, no_show_at FROM checkin_waits WHERE tournament_id = ?").all(tid) as Row[];
  const key = (m: string, p: string) => `${m}|${p}`;
  const known = new Map(rows.map((r) => [key(r.match_id, r.player_id), r]));
  const live = new Set(current.map((c) => key(c.matchId, c.playerId)));
  const limit = noShowMinutes(s) * 60_000;
  const nudges: NoShowNudge[] = [];

  // Checked in, played elsewhere, bracket paused...: no longer waiting.
  for (const r of rows) if (!live.has(key(r.match_id, r.player_id))) db.prepare("DELETE FROM checkin_waits WHERE tournament_id = ? AND match_id = ? AND player_id = ?").run(tid, r.match_id, r.player_id);

  for (const c of current) {
    const r = known.get(key(c.matchId, c.playerId));
    if (!r) {
      db.prepare("INSERT INTO checkin_waits (tournament_id, match_id, player_id, since) VALUES (?, ?, ?, ?)").run(tid, c.matchId, c.playerId, now);
      nudges.push({ playerId: c.playerId, notice: notice(s, tid, c.matchId, c.playerId, "first", 0) });
    } else if (r.no_show_at == null && now - r.since >= limit) {
      db.prepare("UPDATE checkin_waits SET no_show_at = ? WHERE tournament_id = ? AND match_id = ? AND player_id = ?").run(now, tid, c.matchId, c.playerId);
      nudges.push({ playerId: c.playerId, notice: notice(s, tid, c.matchId, c.playerId, "last", Math.round((now - r.since) / 60_000)) });
    }
  }
  return nudges;
}

/** Who is holding up which match, and for how long (for the check-in desk). */
export function listNoShows(db: DB, tid: string, s: TournamentState, now: number): CheckInWaitInfo[] {
  const live = new Set(checkInWaits(s, now).flatMap((w) => w.playerIds.map((p) => `${w.matchId}|${p}`)));
  const limit = noShowMinutes(s) * 60_000;
  const rows = db.prepare("SELECT match_id, player_id, since FROM checkin_waits WHERE tournament_id = ? ORDER BY since").all(tid) as Row[];
  // A wait the server hasn't recorded yet (between ticks) shows as starting now.
  const seen = new Set(rows.map((r) => `${r.match_id}|${r.player_id}`));
  const fresh = [...live].filter((k) => !seen.has(k)).map((k) => ({ match_id: k.split("|")[0], player_id: k.split("|")[1], since: now }));
  return [...rows, ...fresh]
    .filter((r) => live.has(`${r.match_id}|${r.player_id}`))
    .map((r) => ({ matchId: r.match_id, playerId: r.player_id, since: r.since, noShow: now - r.since >= limit }));
}

function notice(s: TournamentState, tid: string, matchId: Id, playerId: Id, kind: "first" | "last", minutes: number): MatchNotice {
  const v = new Resolver(s).view(matchId);
  const ev = s.events.find((e) => e.id === v.def.eventId);
  const mine = [v.teamA, v.teamB].find((t) => t && s.teams[t]?.playerIds.includes(playerId));
  const opp = mine === v.teamA ? v.teamB : v.teamA;
  const vs = opp && s.teams[opp] ? ` vs ${s.teams[opp].name}` : "";
  const label = `${ev?.name ?? "Your match"} #${v.def.number}${vs}`;
  const path = `/t/${tid}/events/${encodeURIComponent(v.def.eventId)}?match=${encodeURIComponent(matchId)}`;
  return kind === "first"
    ? {
        text: "Check in at the desk: your match is ready",
        details: [`${label} is waiting for you. Courts go to other matches until everyone has checked in.`],
        path,
        tag: `checkin-${matchId}`,
      }
    : {
        text: "Last call: check in now",
        details: [`${label} has waited ${minutes} min for you. Check in at the desk, or the director may give the match to your opponents.`],
        path,
        tag: `noshow-${matchId}`,
      };
}
