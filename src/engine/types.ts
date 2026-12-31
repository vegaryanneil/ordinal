import type { EventPrize } from "../shared/prize";
import type { Address } from "../shared/address";
import type { Sponsor, TournamentFlyer } from "../shared/media";
// Core data model. Every format (round robin, single elim, double elim, and
// any chain of them) is expressed as matches whose two slots point at a
// *source*. Advancement is never "moved" imperatively: it is derived by
// resolving sources against recorded results (see resolve.ts).

export type Id = string;

export interface Player {
  id: Id;
  name: string;
  /** When the desk checked them in (ms); absent = not checked in. */
  checkedInAt?: number;
}

export interface Team {
  id: Id;
  eventId: Id;
  name: string;
  playerIds: Id[];
  seed: number;
}

export type SlotSource =
  | { kind: "team"; teamId: Id }
  | { kind: "winner"; matchId: Id }
  | { kind: "loser"; matchId: Id }
  | { kind: "poolRank"; stageId: Id; poolId: Id; rank: number }
  | { kind: "bye" };

export interface ScoringRules {
  /** Games needed to win the match: 1 (one game) or 2 (best of 3). */
  gamesToWin: 1 | 2;
  pointsToWin: number;
  winBy: number;
  /** Optional hard cap (e.g. 15 win by 2, cap at 17). */
  cap?: number;
}

export type StageType = "rr" | "se" | "de";

export interface Pool {
  id: Id;
  name: string;
  entrants: SlotSource[];
}

export interface Stage {
  id: Id;
  eventId: Id;
  name: string;
  type: StageType;
  order: number;
  /** Round robin stages only. */
  pools?: Pool[];
  /** How many places from each pool advance (informational for RR). */
  advancePerPool?: number;
}

export type Bracket = "POOL" | "W" | "L" | "GF" | "GF2" | "3RD";

export interface MatchDef {
  id: Id;
  eventId: Id;
  stageId: Id;
  poolId?: Id;
  bracket: Bracket;
  round: number;
  /** Position within the round, 0-based, used for layout and priority. */
  order: number;
  /** Short human number shown on cards, unique within the event. */
  number: number;
  a: SlotSource;
  b: SlotSource;
  rules: ScoringRules;
  /** Grand-final reset: only played if this match's winner came from slot b. */
  onlyIfWinnerFromB?: Id;
}

export interface TournamentEvent {
  id: Id;
  name: string;
  /** e.g. "Pools → Single elimination" */
  formatLabel: string;
  stageIds: Id[];
  startsAt: string;
  /**
   * Courts open at (ms since epoch): the dispatcher won't call this event's
   * matches before then. Unset = no restriction. Lets a Sunday event sit in
   * the system on Saturday without grabbing courts.
   */
  callFrom?: number | null;
  /** Director paused the event: no matches are called automatically. */
  paused?: boolean;
  /**
   * Court block: the only courts this event's matches are called to (e.g.
   * Mixed uses Courts 1–4). Unset or empty = any court. callFrom gates when;
   * this gates where.
   */
  courtIds?: Id[];
  /** Moneyball: prize pool frozen when the division was drawn. Unset = no prize money. */
  prize?: EventPrize;
}

export type GameScore = [number, number];

export interface Result {
  matchId: Id;
  games: GameScore[];
  /** Teams the score was recorded against; used to detect stale results after corrections. */
  teamA: Id;
  teamB: Id;
  status: "awaiting_confirm" | "final" | "disputed";
  submittedBy: string;
  /** Set when a player (not a director) entered the score. */
  submittedByPlayerId?: Id;
  submittedAt: number;
  confirmedBy?: string;
  note?: string;
}

export interface Court {
  id: Id;
  name: string;
  available: boolean;
}

export interface CourtAssignment {
  matchId: Id;
  courtId: Id;
  calledAt: number;
}

export interface Settings {
  autoDispatch: boolean;
  /** Minimum minutes a player rests between matches. */
  restMinutes: number;
  /** Each bracket plays on up to this many courts of its own until it finishes. Absent or 0 = any open court. */
  courtsPerBracket?: number;
  /** Minutes before an unconfirmed score auto-confirms. */
  autoConfirmMinutes: number;
  /** Matches are only called once everyone in them has checked in at the desk. Absent = off. */
  requireCheckIn?: boolean;
  /** Minutes a ready match waits on someone's check-in before they're flagged as a no-show. Absent = 10. */
  noShowMinutes?: number;
  /** False = this tournament's matches don't change anyone's ORS. Absent = they do. */
  countsForOrs?: boolean;
}

export interface TournamentState {
  id: Id;
  name: string;
  venue: string;
  /** Where it's played. Required for new tournaments; absent on ones made before addresses existed. */
  address?: Address;
  /** Where its times are, e.g. "America/Chicago". Absent on older ones: read it with timeZoneOf. */
  timeZone?: string;
  /** A flyer (image or PDF) the directors uploaded. */
  flyer?: TournamentFlyer;
  /** Sponsors to thank, in the order shown. */
  sponsors?: Sponsor[];
  /** Display text, e.g. "Dec 5 – 7, 2026" (written from startDate/endDate when those are set). */
  dates: string;
  /** First and last day of play, "YYYY-MM-DD". Absent on tournaments made before these existed. */
  startDate?: string;
  endDate?: string;
  players: Record<Id, Player>;
  teams: Record<Id, Team>;
  events: TournamentEvent[];
  stages: Record<Id, Stage>;
  matches: Record<Id, MatchDef>;
  results: Record<Id, Result>;
  courts: Court[];
  assignments: Record<Id, CourtAssignment>; // keyed by matchId
  /** With settings.courtsPerBracket: the courts each bracket has right now. Kept up to date by the dispatcher. */
  bracketCourts?: Record<Id, Id[]>;
  /** When each match became final (ms), for player rest calculations. */
  finishedAt: Record<Id, number>;
  settings: Settings;
}

// ---- Derived (computed) types --------------------------------------------

export const BYE = "BYE" as const;
export type Resolved = Id | typeof BYE | undefined; // undefined = not known yet

export type MatchStatus =
  | "waiting" // one or both teams not known yet
  | "ready" // both teams known, no court
  | "called" // on a court
  | "awaiting_confirm"
  | "disputed"
  | "final"
  | "bye" // auto-advanced
  | "skipped" // e.g. grand-final reset not needed
  | "conflict"; // result recorded against teams that no longer occupy this match

export interface MatchView {
  def: MatchDef;
  teamA: Resolved;
  teamB: Resolved;
  status: MatchStatus;
  winner: Resolved;
  loser: Resolved;
  result?: Result;
  courtId?: Id;
}

export interface StandingRow {
  teamId: Id;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  diff: number;
  played: number;
  rank: number;
  /** Plain-language reason for this position. */
  why: string;
}
