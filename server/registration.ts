import { setEventSchedule } from "../src/engine/actions";
import { validEmail } from "../src/shared/email";
import { kindForTeamSize, ratingTags } from "./ratings";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { FORMAT_LABELS } from "../src/engine/formats";
import { addEvent, addPlayers } from "../src/engine/tournament";
import type { Player, ScoringRules } from "../src/engine/types";
import type {
  AdminDivision,
  AdminEntry,
  DivisionFormat,
  DivisionStatus,
  MemberStatus,
  MyEntry,
  MyOrder,
  MyRegistration,
  NewDivisionInput,
  OwedItem,
  PublicDivision,
  PublicUser,
  RegistrationAdmin,
  RegistrationOverview,
  RegistrationSettings,
} from "../src/shared/api";
import { SERVICE_FEE_LABEL } from "../src/shared/api";
import { LEGAL } from "../src/shared/legal";
import { tx, type DB } from "./db";
import { formatPhone, normalizePhone } from "./sms";
import type { PaymentProvider } from "./payments";
import { addServiceFee, feesKept, notOnlineError, paidServiceFees, payoutTarget, serviceFeeDue } from "./payouts";
import { inLeague, leagueFeePaid, leagueOfOrder } from "./leagueOrders";
import { earlyCheckIn, venueDay } from "./selfCheckin";
import { checkCallFrom, venueLabel, HttpError, linkedPlayerId, linkPlayer, loadTournament, mutateTournament, type Applied } from "./tournaments";
import { STANDARD_BRACKETS } from "../src/shared/standardBrackets";
import { rankTeams, type SeedTeam } from "../src/shared/seeding";
import { cleanPrize, payoutsFor, poolFrom, type PrizeConfig } from "../src/shared/prize";
import { stateTimeZone } from "../src/shared/address";
import { timeZoneOf } from "../src/shared/timezones";
import { ageOn, checkEligibility, divisionGenderFromName, GENDERS, hasRules, playerProblem, teamProblem, todayIso, type Eligibility, type Gender, type PlayerFacts } from "../src/shared/eligibility";

// Registration rules
// - A division has a team limit. A new entry is "active" if there's room,
//   otherwise it joins the waitlist (no payment is taken for waitlisted entries).
// - An active entry holds its spot for `holdHours` until it is *confirmed*:
//   every member has accepted and paid. Unconfirmed holds are released when
//   they expire, and the next waitlisted entry is offered the spot.
// - When a spot opens, the next waitlisted team gets an *offer*: the spot is
//   held for them for `offerHours` and they're emailed/texted/pushed. Claiming
//   makes the entry active (with the usual payment hold). Passing, or letting
//   the offer run out, takes them off the waitlist and the spot is offered to
//   the next team. `offerHours` = 0 gives spots straight away, with no offer.
// - Each player pays their own share: the tournament entry fee once, plus the
//   division fee for each division they're in.
// - Withdrawing before the refund deadline (and before the draw) refunds what
//   that entry's members paid for it; the entry fee is refunded too if that
//   player has no other active entries left.
// - Drawing a division turns its confirmed teams into a bracket, with player
//   profiles linked to the players' accounts so they can score right away.

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const HOUR = 3_600_000;
/** How long a waitlisted team has to claim an open spot, unless the director changes it. */
export const DEFAULT_OFFER_HOURS = 24;

// ---- Row types -------------------------------------------------------------

interface DivisionRow {
  id: string;
  tournament_id: string;
  name: string;
  team_size: number;
  fee_cents: number;
  max_teams: number;
  starts_at: string;
  call_from: number | null;
  format_json: string;
  status: DivisionStatus;
  event_id: string | null;
  created_at: number;
  eligibility_json: string | null;
  prize_json: string | null;
}
interface EntryRow {
  id: string;
  division_id: string;
  state: "active" | "waitlisted" | "withdrawn";
  hold_expires_at: number | null;
  looking_for_partner: number;
  seed: number | null;
  created_at: number;
  withdrawn_reason: string | null;
  /** Waitlisted entries only: the open spot is held for this team until then. */
  offer_expires_at: number | null;
  offered_at: number | null;
  offer_notified_at: number | null;
}
interface MemberRow {
  id: string;
  entry_id: string;
  role: "captain" | "partner";
  user_id: string | null;
  invite_email: string | null;
  invite_token_hash: string | null;
  status: MemberStatus;
}
interface OrderRow {
  id: string;
  tournament_id: string;
  user_id: string;
  amount_cents: number;
  currency: string;
  status: "pending" | "paid" | "canceled";
  provider: string;
  provider_ref: string | null;
  payment_ref: string | null;
  created_at: number;
  paid_at: number | null;
  /** The club's Stripe account that took the payment; null = paid at the desk. */
  destination_account: string | null;
  platform_fee_cents: number;
}
export interface ItemRow {
  id: string;
  order_id: string;
  kind: "entry_fee" | "division_fee" | "league_fee" | "service_fee";
  member_id: string | null;
  description: string;
  amount_cents: number;
  status: "pending" | "paid" | "refunded" | "void";
}

// ---- Settings --------------------------------------------------------------

export function getSettings(db: DB, tid: string): RegistrationSettings {
  const r = db.prepare("SELECT * FROM registration_settings WHERE tournament_id = ?").get(tid) as
    | { open: number; entry_fee_cents: number; currency: string; refund_until: number | null; hold_hours: number; offer_hours: number }
    | undefined;
  return r
    ? { open: !!r.open, entryFeeCents: r.entry_fee_cents, currency: r.currency, refundUntil: r.refund_until, holdHours: r.hold_hours, offerHours: r.offer_hours }
    : { open: false, entryFeeCents: 0, currency: "usd", refundUntil: null, holdHours: 48, offerHours: DEFAULT_OFFER_HOURS };
}

const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export function updateSettings(db: DB, tid: string, input: Partial<RegistrationSettings>) {
  const cur = getSettings(db, tid);
  const next = { ...cur };
  if (input.open !== undefined) next.open = !!input.open;
  if (input.entryFeeCents !== undefined) {
    if (!isInt(input.entryFeeCents, 0, 1_000_000)) throw new HttpError(400, "Entry fee must be between $0 and $10,000.");
    next.entryFeeCents = input.entryFeeCents;
  }
  if (input.refundUntil !== undefined) {
    if (input.refundUntil !== null && !isInt(input.refundUntil, 0, 8.64e15)) throw new HttpError(400, "Invalid refund deadline.");
    next.refundUntil = input.refundUntil;
  }
  if (input.holdHours !== undefined) {
    if (!isInt(input.holdHours, 1, 24 * 30)) throw new HttpError(400, "Hold time must be 1 hour to 30 days.");
    next.holdHours = input.holdHours;
  }
  if (input.offerHours !== undefined) {
    if (!isInt(input.offerHours, 0, 24 * 7)) throw new HttpError(400, "Time to claim a spot must be 0 hours (no offer) to 7 days.");
    next.offerHours = input.offerHours;
  }
  db.prepare(
    `INSERT INTO registration_settings (tournament_id, open, entry_fee_cents, currency, refund_until, hold_hours, offer_hours) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (tournament_id) DO UPDATE SET open = excluded.open, entry_fee_cents = excluded.entry_fee_cents,
       currency = excluded.currency, refund_until = excluded.refund_until, hold_hours = excluded.hold_hours, offer_hours = excluded.offer_hours`,
  ).run(tid, next.open ? 1 : 0, next.entryFeeCents, next.currency, next.refundUntil, next.holdHours, next.offerHours);
  return next;
}

// ---- Divisions -------------------------------------------------------------

function checkRules(v: unknown): ScoringRules {
  const r = v as ScoringRules;
  if (!r || (r.gamesToWin !== 1 && r.gamesToWin !== 2) || !isInt(r.pointsToWin, 5, 31) || !isInt(r.winBy, 1, 2))
    throw new HttpError(400, "Invalid scoring rules.");
  return { gamesToWin: r.gamesToWin, pointsToWin: r.pointsToWin, winBy: r.winBy };
}

function checkFormat(v: unknown): DivisionFormat {
  const f = v as DivisionFormat;
  if (!f || !(f.format in FORMAT_LABELS)) throw new HttpError(400, "Unknown format.");
  return {
    format: f.format,
    rules: checkRules(f.rules),
    playoffRules: f.playoffRules ? checkRules(f.playoffRules) : undefined,
    pools: isInt(f.pools, 1, 16) ? f.pools : 2,
    advancePerPool: isInt(f.advancePerPool, 1, 16) ? f.advancePerPool : 2,
    thirdPlace: !!f.thirdPlace,
    gfReset: !!f.gfReset,
    doubleRoundRobin: !!f.doubleRoundRobin,
  };
}

export function createDivision(db: DB, tid: string, input: NewDivisionInput, now = Date.now()): string {
  const i = input ?? ({} as NewDivisionInput);
  if (typeof i.name !== "string" || !i.name.trim() || i.name.length > 80) throw new HttpError(400, "Give the division a name.");
  if (i.teamSize !== 1 && i.teamSize !== 2) throw new HttpError(400, "Team size must be 1 (singles) or 2 (doubles).");
  if (!isInt(i.feeCents, 0, 1_000_000)) throw new HttpError(400, "Fee must be between $0 and $10,000.");
  if (!isInt(i.maxTeams, 2, 256)) throw new HttpError(400, "Team limit must be 2–256.");
  const callFrom = checkCallFrom(i.callFrom);
  const id = randomUUID();
  // No rules given at all (seeds, older clients): men's/women's/mixed from the name. The director's form always sends its choice.
  const guessed = i.eligibility === undefined ? divisionGenderFromName(i.name) : null;
  const rules = cleanEligibility(guessed ? { gender: guessed } : i.eligibility, i.teamSize);
  db.prepare(
    "INSERT INTO divisions (id, tournament_id, name, team_size, fee_cents, max_teams, starts_at, call_from, format_json, status, created_at, eligibility_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)",
  ).run(id, tid, i.name.trim(), i.teamSize, i.feeCents, i.maxTeams, callFrom ? venueLabel(db, tid, callFrom) : typeof i.startsAt === "string" ? i.startsAt.slice(0, 40) : "",
    callFrom ?? null, JSON.stringify(checkFormat(i.format)), now, rules ? JSON.stringify(rules) : null);
  return id;
}

// ---- Standard brackets ---------------------------------------------------------

/** How standard brackets are played until the director changes them: two pools, top two into a playoff. */
const STANDARD_FORMAT = {
  format: "pools_se" as const,
  rules: { gamesToWin: 1 as const, pointsToWin: 11, winBy: 2 },
  playoffRules: { gamesToWin: 1 as const, pointsToWin: 15, winBy: 2 },
  pools: 2,
  advancePerPool: 2,
  thirdPlace: true,
  gfReset: false,
};

/**
 * Adds standard brackets the tournament doesn't have yet (matched by name), in the
 * standard order: all of them, or just `keys`. New tournaments start with all of them.
 */
export function addStandardDivisions(db: DB, tid: string, keys?: unknown, now = Date.now()): number {
  const wanted = Array.isArray(keys) ? new Set(keys.filter((k): k is string => typeof k === "string")) : null;
  const have = new Set((db.prepare("SELECT name FROM divisions WHERE tournament_id = ?").all(tid) as { name: string }[]).map((d) => d.name.trim().toLowerCase()));
  const last = (db.prepare("SELECT MAX(created_at) AS t FROM divisions WHERE tournament_id = ?").get(tid) as { t: number | null }).t ?? 0;
  let at = Math.max(now, last + 1);
  let added = 0;
  tx(db, () => {
    for (const b of STANDARD_BRACKETS) {
      if ((wanted && !wanted.has(b.key)) || have.has(b.name.toLowerCase())) continue;
      // One millisecond apart, so they list in this order.
      createDivision(db, tid, { name: b.name, teamSize: b.teamSize, feeCents: 0, maxTeams: 16, startsAt: "", format: STANDARD_FORMAT, eligibility: b.eligibility }, at++);
      added++;
    }
  });
  return added;
}

/**
 * Removes several divisions at once. Ones that are drawn, or that still have teams
 * signed up (or on the waitlist), are kept and listed with the reason.
 */
export function removeDivisions(db: DB, tid: string, ids: unknown): { removed: number; kept: { name: string; reason: string }[] } {
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) throw new HttpError(400, "Choose the divisions to remove.");
  if (ids.length > 200) throw new HttpError(400, "Remove up to 200 divisions at a time.");
  const kept: { name: string; reason: string }[] = [];
  let removed = 0;
  const teams = db.prepare("SELECT COUNT(*) AS n FROM entries WHERE division_id = ? AND state != 'withdrawn'");
  tx(db, () => {
    for (const id of new Set(ids as string[])) {
      const d = db.prepare("SELECT id, name, status FROM divisions WHERE id = ? AND tournament_id = ?").get(id, tid) as { id: string; name: string; status: string } | undefined;
      if (!d) continue;
      if (d.status === "drawn") {
        kept.push({ name: d.name, reason: "its bracket is already drawn" });
        continue;
      }
      const n = (teams.get(id) as { n: number }).n;
      if (n > 0) {
        kept.push({ name: d.name, reason: `${n} ${n === 1 ? "team has" : "teams have"} signed up` });
        continue;
      }
      deleteDivision(db, tid, id);
      removed++;
    }
  });
  return { removed, kept };
}

// ---- Eligibility -------------------------------------------------------------

function cleanEligibility(raw: unknown, teamSize: number): Eligibility | null {
  try {
    return checkEligibility(raw, teamSize);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "Invalid eligibility rules.");
  }
}

const rulesOf = (d: DivisionRow): Eligibility | null => (d.eligibility_json ? (JSON.parse(d.eligibility_json) as Eligibility) : null);

/** Ages are checked on the tournament's first day (or today, if it has no dates). */
function ageDate(db: DB, tid: string): string {
  const r = db.prepare("SELECT json_extract(state_json, '$.startDate') AS d FROM tournaments WHERE id = ?").get(tid) as { d: string | null } | undefined;
  return r?.d && /^\d{4}-\d{2}-\d{2}$/.test(r.d) ? r.d : todayIso();
}

/** A player's ratings (for the division's kind) and date of birth. */
function factsFor(db: DB, userId: string, teamSize: number, tags = ratingTags(db)): PlayerFacts {
  const u = db.prepare("SELECT name, dupr_doubles, dupr_singles, birth_date, gender FROM users WHERE id = ?").get(userId) as
    | { name: string; dupr_doubles: number | null; dupr_singles: number | null; birth_date: string | null; gender: Gender | null }
    | undefined;
  const kind = kindForTeamSize(teamSize);
  return {
    name: u?.name ?? "Player",
    ors: tags.user(userId, kind)?.rating ?? null,
    dupr: (kind === "doubles" ? u?.dupr_doubles : u?.dupr_singles) ?? null,
    birthDate: u?.birth_date ?? null,
    gender: u?.gender ?? null,
  };
}

/** A player's mobile number on file (formatted), confirmed or not. */
function phoneOf(db: DB, userId: string): string | null {
  const u = db.prepare("SELECT phone FROM users WHERE id = ?").get(userId) as { phone: string | null } | undefined;
  return u?.phone ? formatPhone(u.phone) : null;
}

/**
 * Directors need two ways to reach every player: email and phone. Signing up
 * for an event needs a mobile number on file; one given here is saved to the
 * account (not confirmed, and texts stay off until the player turns them on).
 */
function ensurePhone(db: DB, userId: string, raw: unknown) {
  if (phoneOf(db, userId)) return;
  if (raw == null || (typeof raw === "string" && !raw.trim())) throw new HttpError(400, "Add your mobile number so the director can reach you on event day.");
  const phone = normalizePhone(raw);
  if (!phone) throw new HttpError(400, "Enter a mobile number, e.g. (555) 123-4567, or +44 7700 900123 outside the US and Canada.");
  db.prepare("UPDATE users SET phone = ?, phone_verified_at = NULL WHERE id = ?").run(phone, userId);
}

/** Throws if this player (and, once complete, their team) can't play in the division. */
function enforceEligibility(db: DB, d: DivisionRow, userId: string, teammates: string[] = []) {
  const rules = rulesOf(d);
  if (!hasRules(rules)) return;
  const me = factsFor(db, userId, d.team_size);
  const problem = playerProblem(rules, me, ageDate(db, d.tournament_id), true);
  if (problem) throw new HttpError(403, problem);
  const team = teamProblem(rules, [me, ...teammates.map((id) => factsFor(db, id, d.team_size))]);
  if (team) throw new HttpError(403, team);
}

/** Saves a player's gender, or clears it (null or "" = prefer not to say). */
export function setGender(db: DB, userId: string, raw: unknown): Gender | null {
  if (raw === null || raw === "" || raw === undefined) {
    db.prepare("UPDATE users SET gender = NULL WHERE id = ?").run(userId);
    return null;
  }
  if (!GENDERS.includes(raw as Gender)) throw new HttpError(400, "Choose male, female or prefer not to say.");
  db.prepare("UPDATE users SET gender = ? WHERE id = ?").run(raw as Gender, userId);
  return raw as Gender;
}

/** Saves (or clears) a player's date of birth. */
export function setBirthDate(db: DB, userId: string, raw: unknown, now = Date.now()) {
  if (raw === null || raw === "") {
    db.prepare("UPDATE users SET birth_date = NULL WHERE id = ?").run(userId);
    return null;
  }
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) throw new HttpError(400, "Enter your date of birth.");
  const age = ageOn(raw, todayIso(now));
  if (age < 0 || age > 115) throw new HttpError(400, "Check your date of birth.");
  // Under 13 (COPPA): keep nothing, and take the profile out of public view until a parent deletes the account.
  if (age < LEGAL.minAge) {
    db.prepare("UPDATE users SET birth_date = NULL, profile_public = 0 WHERE id = ?").run(userId);
    throw new HttpError(400, `Accounts are for ages ${LEGAL.minAge} and up, so we didn't save this date and made the profile private. If it's right, ask a parent to delete this account at the bottom of this page.`);
  }
  db.prepare("UPDATE users SET birth_date = ? WHERE id = ?").run(raw, userId);
  return raw;
}

function division(db: DB, tid: string, id: string): DivisionRow {
  const d = db.prepare("SELECT * FROM divisions WHERE id = ? AND tournament_id = ?").get(id, tid) as DivisionRow | undefined;
  if (!d) throw new HttpError(404, "Division not found.");
  return d;
}

export function updateDivision(
  db: DB,
  tid: string,
  id: string,
  input: { status?: DivisionStatus; maxTeams?: number; feeCents?: number; callFrom?: number | null; startsAt?: string; eligibility?: unknown; prize?: unknown },
  now = Date.now(),
) {
  const d = division(db, tid, id);
  if (d.status === "drawn") throw new HttpError(400, "This division's bracket has already been drawn.");
  // New rules apply to new sign-ups; teams already in are flagged for the director, not removed.
  if (input.eligibility !== undefined) {
    const rules = cleanEligibility(input.eligibility, d.team_size);
    db.prepare("UPDATE divisions SET eligibility_json = ? WHERE id = ?").run(rules ? JSON.stringify(rules) : null, id);
  }
  if (input.prize !== undefined) {
    let prize: PrizeConfig | null;
    try {
      prize = cleanPrize(input.prize);
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : "Invalid prize settings.");
    }
    db.prepare("UPDATE divisions SET prize_json = ? WHERE id = ?").run(prize ? JSON.stringify(prize) : null, id);
  }
  if (input.status !== undefined) {
    if (input.status !== "open" && input.status !== "closed") throw new HttpError(400, "Status must be open or closed.");
    db.prepare("UPDATE divisions SET status = ? WHERE id = ?").run(input.status, id);
  }
  if (input.maxTeams !== undefined) {
    if (!isInt(input.maxTeams, 2, 256)) throw new HttpError(400, "Team limit must be 2–256.");
    const active = countActive(db, id);
    if (input.maxTeams < active) throw new HttpError(400, `${active} teams already hold spots. Withdraw some first, or set the limit to at least ${active}.`);
    db.prepare("UPDATE divisions SET max_teams = ? WHERE id = ?").run(input.maxTeams, id);
    // Fewer spots than active teams + open offers: take back the newest offers.
    for (let extra = countHeld(db, id) - input.maxTeams; extra > 0; extra--)
      db.prepare(
        "UPDATE entries SET offer_expires_at = NULL, offered_at = NULL, offer_notified_at = NULL WHERE id = (SELECT id FROM entries WHERE division_id = ? AND state = 'waitlisted' AND offer_expires_at IS NOT NULL ORDER BY offered_at DESC, rowid DESC LIMIT 1)",
      ).run(id);
    promoteWaitlist(db, tid, id, now);
  }
  if (typeof input.startsAt === "string") db.prepare("UPDATE divisions SET starts_at = ? WHERE id = ?").run(input.startsAt.slice(0, 40), id);
  if (input.callFrom !== undefined) {
    const at = checkCallFrom(input.callFrom) ?? null;
    db.prepare("UPDATE divisions SET call_from = ?, starts_at = ? WHERE id = ?").run(at, at ? venueLabel(db, tid, at) : typeof input.startsAt === "string" ? input.startsAt.slice(0, 40) : "", id);
  }
  if (input.feeCents !== undefined) {
    if (!isInt(input.feeCents, 0, 1_000_000)) throw new HttpError(400, "Fee must be between $0 and $10,000.");
    db.prepare("UPDATE divisions SET fee_cents = ? WHERE id = ?").run(input.feeCents, id);
  }
}

export function deleteDivision(db: DB, tid: string, id: string) {
  const d = division(db, tid, id);
  const paid = db
    .prepare(
      `SELECT COUNT(*) AS n FROM order_items oi JOIN entry_members m ON m.id = oi.member_id JOIN entries e ON e.id = m.entry_id
       WHERE e.division_id = ? AND oi.status = 'paid'`,
    )
    .get(d.id) as { n: number };
  if (paid.n > 0) throw new HttpError(400, "Players have paid for this division. Withdraw (and refund) their entries first.");
  db.prepare("DELETE FROM divisions WHERE id = ?").run(id);
}

/**
 * One start time for many brackets, drawn or not; null clears it. All or nothing, except that a division
 * drawn since the page loaded has its bracket set instead. Returns the new state if any drawn bracket changed.
 */
export function setStartTimes(db: DB, tid: string, input: { divisionIds?: unknown; eventIds?: unknown; callFrom?: unknown }, now = Date.now()): Applied | null {
  const list = (v: unknown): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new HttpError(400, "Choose the brackets to set.");
    return v;
  };
  const divisionIds = new Set(list(input.divisionIds));
  const eventIds = new Set(list(input.eventIds));
  if (!divisionIds.size && !eventIds.size) throw new HttpError(400, "Choose the brackets to set.");
  if (divisionIds.size + eventIds.size > 200) throw new HttpError(400, "Set up to 200 brackets at a time.");
  if (input.callFrom === undefined) throw new HttpError(400, "Choose a date and time.");
  const at = checkCallFrom(input.callFrom) ?? null;
  const label = at ? venueLabel(db, tid, at) : "";
  const undrawn: string[] = [];
  for (const id of divisionIds) {
    const d = division(db, tid, id);
    if (d.status !== "drawn") undrawn.push(id);
    else if (d.event_id) eventIds.add(d.event_id);
  }
  return tx(db, () => {
    const set = db.prepare("UPDATE divisions SET call_from = ?, starts_at = ? WHERE id = ? AND tournament_id = ?");
    for (const id of undrawn) set.run(at, label, id, tid);
    if (!eventIds.size) return null;
    return mutateTournament(
      db,
      tid,
      (s) =>
        [...eventIds].reduce((state, id) => {
          const r = setEventSchedule(state, id, { callFrom: at, startsAt: label });
          if (!r.ok) throw new HttpError(404, r.error);
          return r.state;
        }, s),
      now,
    );
  });
}

// ---- Status helpers ----------------------------------------------------------

function countActive(db: DB, divisionId: string): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM entries WHERE division_id = ? AND state = 'active'").get(divisionId) as { n: number }).n;
}

/** Spots taken: active teams plus spots held open for a waitlisted team's offer. */
function countHeld(db: DB, divisionId: string): number {
  return (
    db.prepare("SELECT COUNT(*) AS n FROM entries WHERE division_id = ? AND (state = 'active' OR (state = 'waitlisted' AND offer_expires_at IS NOT NULL))").get(divisionId) as {
      n: number;
    }
  ).n;
}

const CLEAR_OFFER = "offer_expires_at = NULL, offered_at = NULL, offer_notified_at = NULL";

function members(db: DB, entryId: string): MemberRow[] {
  return db.prepare("SELECT * FROM entry_members WHERE entry_id = ? ORDER BY role = 'partner'").all(entryId) as unknown as MemberRow[];
}

function paidDivisionFee(db: DB, memberId: string): number {
  return (
    db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM order_items WHERE member_id = ? AND kind = 'division_fee' AND status = 'paid'").get(memberId) as {
      c: number;
    }
  ).c;
}

function entryFeePaid(db: DB, tid: string, userId: string): boolean {
  return !!db
    .prepare(
      "SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.tournament_id = ? AND o.user_id = ? AND oi.kind = 'entry_fee' AND oi.status = 'paid'",
    )
    .get(tid, userId);
}

function memberPaid(db: DB, tid: string, d: DivisionRow, m: MemberRow): boolean {
  if (m.status !== "accepted" || !m.user_id) return false;
  const settings = getSettings(db, tid);
  const feeOk = d.fee_cents === 0 || paidDivisionFee(db, m.id) > 0;
  const entryOk = settings.entryFeeCents === 0 || entryFeePaid(db, tid, m.user_id);
  return feeOk && entryOk;
}

function isConfirmed(db: DB, tid: string, d: DivisionRow, e: EntryRow): boolean {
  if (e.state !== "active") return false;
  const ms = members(db, e.id);
  return ms.length === d.team_size && ms.every((m) => memberPaid(db, tid, d, m));
}

function userName(db: DB, id: string | null): string | null {
  if (!id) return null;
  return (db.prepare("SELECT name FROM users WHERE id = ?").get(id) as { name: string } | undefined)?.name ?? null;
}

/** Clear the hold on any entry that has become confirmed. */
function refreshConfirmations(db: DB, tid: string) {
  const rows = db
    .prepare(
      "SELECT e.*, d.id AS d_id FROM entries e JOIN divisions d ON d.id = e.division_id WHERE d.tournament_id = ? AND e.state = 'active' AND e.hold_expires_at IS NOT NULL",
    )
    .all(tid) as unknown as (EntryRow & { d_id: string })[];
  for (const e of rows) {
    const d = division(db, tid, e.d_id);
    if (isConfirmed(db, tid, d, e)) db.prepare("UPDATE entries SET hold_expires_at = NULL WHERE id = ?").run(e.id);
  }
}

function promoteWaitlist(db: DB, tid: string, divisionId: string, now: number) {
  const d = division(db, tid, divisionId);
  if (d.status === "drawn") return;
  const settings = getSettings(db, tid);
  while (countHeld(db, divisionId) < d.max_teams) {
    const next = db
      .prepare("SELECT id FROM entries WHERE division_id = ? AND state = 'waitlisted' AND offer_expires_at IS NULL ORDER BY created_at, rowid LIMIT 1")
      .get(divisionId) as { id: string } | undefined;
    if (!next) break;
    if (settings.offerHours === 0) db.prepare("UPDATE entries SET state = 'active', hold_expires_at = ? WHERE id = ?").run(now + settings.holdHours * HOUR, next.id);
    // The team is told about it by the next sendOffers pass (see takeOfferNotices).
    else db.prepare("UPDATE entries SET offer_expires_at = ?, offered_at = ?, offer_notified_at = NULL WHERE id = ?").run(now + settings.offerHours * HOUR, now, next.id);
  }
}

/** A waitlisted team takes the spot it was offered. */
export function claimOffer(db: DB, tid: string, user: PublicUser, entryId: string, now = Date.now()) {
  return tx(db, () => {
    const { e, d } = entryOf(db, tid, entryId);
    if (!members(db, e.id).some((m) => m.user_id === user.id && m.status === "accepted")) throw new HttpError(403, "This isn't your team.");
    if (d.status === "drawn") throw new HttpError(400, "The bracket has already been drawn.");
    if (e.state === "active") return { state: "active" as const };
    if (e.state !== "waitlisted" || e.offer_expires_at === null) throw new HttpError(400, "There's no open spot for this team right now.");
    if (e.offer_expires_at < now) throw new HttpError(410, "Sorry, the time to claim this spot ran out.");
    db.prepare(`UPDATE entries SET state = 'active', hold_expires_at = ?, ${CLEAR_OFFER} WHERE id = ?`).run(now + getSettings(db, tid).holdHours * HOUR, e.id);
    refreshConfirmations(db, tid);
    return { state: "active" as const };
  });
}

/** A waitlisted team turns down its offer: it leaves the waitlist and the spot goes to the next team. */
export async function declineOffer(db: DB, tid: string, user: PublicUser, entryId: string, provider: PaymentProvider | null, now = Date.now()) {
  const { e } = entryOf(db, tid, entryId);
  if (!members(db, e.id).some((m) => m.user_id === user.id && m.status === "accepted")) throw new HttpError(403, "This isn't your team.");
  if (e.state !== "waitlisted" || e.offer_expires_at === null) throw new HttpError(400, "There's no open spot for this team right now.");
  return withdraw(db, tid, user, e.id, { byDirector: false, reason: `${user.name} passed on the open spot` }, provider, now);
}

/** One team to tell about a new offer. */
export interface OfferNotice {
  tournamentId: string;
  tournament: string;
  entryId: string;
  division: string;
  expiresAt: number;
  /** Accepted team members with accounts. */
  userIds: string[];
}

/** Offers nobody has been told about yet; marks them as told. */
export function takeOfferNotices(db: DB, now = Date.now()): OfferNotice[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.offer_expires_at, d.name AS division, d.tournament_id AS tid, json_extract(t.state_json, '$.name') AS tournament
       FROM entries e JOIN divisions d ON d.id = e.division_id JOIN tournaments t ON t.id = d.tournament_id
       WHERE e.state = 'waitlisted' AND e.offer_expires_at IS NOT NULL AND e.offer_notified_at IS NULL AND e.offer_expires_at > ?`,
    )
    .all(now) as { id: string; offer_expires_at: number; division: string; tid: string; tournament: string | null }[];
  return rows.map((r) => {
    db.prepare("UPDATE entries SET offer_notified_at = ? WHERE id = ?").run(now, r.id);
    return {
      tournamentId: r.tid,
      tournament: r.tournament ?? "your tournament",
      entryId: r.id,
      division: r.division,
      expiresAt: r.offer_expires_at,
      userIds: members(db, r.id)
        .filter((m) => m.status === "accepted" && m.user_id)
        .map((m) => m.user_id!),
    };
  });
}

/**
 * The id a division's bracket gets when it's drawn. Following a division uses
 * this id, so the follow carries over to the bracket without any migration.
 */
export const divisionEventId = (divisionId: string) => `div-${divisionId.slice(0, 8)}`;

/** One active entry in a division that's still taking registrations. */
export interface SignupSnapshotEntry {
  tournamentId: string;
  division: string;
  teamSize: number;
  /** Bracket id followers use for this division. */
  followId: string;
  /** Accepted members' names, captain first. */
  names: string[];
}
export type SignupSnapshot = Map<string, SignupSnapshotEntry>;

/** Every active entry in every division not yet drawn, keyed by entry id. Compared before and after a change to find new sign-ups. */
export function signupSnapshot(db: DB): SignupSnapshot {
  const rows = db
    .prepare(
      `SELECT e.id AS entryId, d.id AS divisionId, d.tournament_id AS tid, d.name AS division, d.team_size AS teamSize, u.name AS name
         FROM entries e
         JOIN divisions d ON d.id = e.division_id
         LEFT JOIN entry_members m ON m.entry_id = e.id AND m.status = 'accepted' AND m.user_id IS NOT NULL
         LEFT JOIN users u ON u.id = m.user_id
        WHERE e.state = 'active' AND d.status != 'drawn'
        ORDER BY e.id, m.role = 'partner', m.rowid`,
    )
    .all() as { entryId: string; divisionId: string; tid: string; division: string; teamSize: number; name: string | null }[];
  const snap: SignupSnapshot = new Map();
  for (const r of rows) {
    let e = snap.get(r.entryId);
    if (!e) snap.set(r.entryId, (e = { tournamentId: r.tid, division: r.division, teamSize: r.teamSize, followId: divisionEventId(r.divisionId), names: [] }));
    if (r.name) e.names.push(r.name);
  }
  return snap;
}

export interface SignupAlert {
  tournamentId: string;
  followId: string;
  text: string;
  tag: string;
}

/** New teams and players, and teams whose partner just joined, between two snapshots. */
export function signupAlerts(before: SignupSnapshot, after: SignupSnapshot): SignupAlert[] {
  const out: SignupAlert[] = [];
  for (const [entryId, e] of after) {
    const was = before.get(entryId);
    if (was && was.names.length >= e.names.length) continue; // nothing new
    if (!e.names.length) continue;
    const doubles = e.teamSize > 1;
    const full = e.names.length >= e.teamSize;
    const who = doubles ? `${e.names.join(" & ")}${full ? "" : " & partner TBD"}` : e.names[0];
    const text = was ? `Team complete in ${e.division}: ${who}` : doubles ? `New team in ${e.division}: ${who}` : `New player in ${e.division}: ${who}`;
    out.push({ tournamentId: e.tournamentId, followId: e.followId, text, tag: `signup:${entryId}` });
  }
  return out;
}

// ---- Public & personal views -------------------------------------------------

export function overview(db: DB, tid: string, provider: PaymentProvider | null, platformFeeCents = 0): RegistrationOverview {
  const divs = db.prepare("SELECT * FROM divisions WHERE tournament_id = ? ORDER BY created_at").all(tid) as unknown as DivisionRow[];
  const needPartners: RegistrationOverview["needPartners"] = [];
  const tags = ratingTags(db);
  const divisions: PublicDivision[] = divs.map((d) => {
    const es = db.prepare("SELECT * FROM entries WHERE division_id = ? AND state != 'withdrawn' ORDER BY created_at, rowid").all(d.id) as unknown as EntryRow[];
    const active = es.filter((e) => e.state === "active");
    const teams = active.map((e) => {
      const ms = members(db, e.id);
      const accepted = ms.filter((m) => m.status === "accepted");
      const names = accepted.map((m) => userName(db, m.user_id) ?? "Player");
      const ratings = accepted.map((m) => tags.user(m.user_id, kindForTeamSize(d.team_size)));
      const needsPartner = d.team_size === 2 && ms.some((m) => m.status !== "accepted");
      if (needsPartner && e.looking_for_partner) needPartners.push({ divisionId: d.id, division: d.name, name: names[0] ?? "Player", userId: accepted[0]?.user_id ?? null });
      return { names, people: accepted.map((m) => ({ userId: m.user_id })), ratings, confirmed: isConfirmed(db, tid, d, e), needsPartner };
    });
    return publicDivision(
      d,
      teams,
      es.filter((e) => e.state === "waitlisted").length,
      es.filter((e) => e.state === "waitlisted" && e.offer_expires_at !== null).length,
      divisionCollected(db, d.id),
    );
  });
  const online = !!provider && payoutTarget(db, tid, provider).online;
  return { settings: getSettings(db, tid), divisions, needPartners, payments: online ? provider.name : "off", serviceFeeCents: online ? platformFeeCents : 0 };
}

const prizeOf = (d: DivisionRow): PrizeConfig | null => (d.prize_json ? (JSON.parse(d.prize_json) as PrizeConfig) : null);

/** Division fees paid and not refunded. */
function divisionCollected(db: DB, divisionId: string): number {
  return (
    db
      .prepare(
        `SELECT COALESCE(SUM(oi.amount_cents), 0) AS c FROM order_items oi JOIN entry_members m ON m.id = oi.member_id JOIN entries e ON e.id = m.entry_id
         WHERE e.division_id = ? AND oi.kind = 'division_fee' AND oi.status = 'paid'`,
      )
      .get(divisionId) as { c: number }
  ).c;
}

function divisionPrize(d: DivisionRow, collectedCents: number): PublicDivision["prize"] {
  const cfg = prizeOf(d);
  if (!cfg) return null;
  const poolCents = poolFrom(collectedCents, cfg);
  return { ...cfg, poolCents, fullPoolCents: poolFrom(d.fee_cents * d.team_size * d.max_teams, cfg), payouts: payoutsFor(poolCents, cfg.splits) };
}

function publicDivision(d: DivisionRow, teams: PublicDivision["teams"], waitlist: number, offered: number, collectedCents: number): PublicDivision {
  const format = JSON.parse(d.format_json) as DivisionFormat;
  return {
    id: d.id,
    name: d.name,
    teamSize: d.team_size as 1 | 2,
    feeCents: d.fee_cents,
    maxTeams: d.max_teams,
    startsAt: d.starts_at,
    formatLabel: FORMAT_LABELS[format.format],
    callFrom: d.call_from,
    status: d.status,
    eventId: d.event_id,
    followId: d.event_id ?? divisionEventId(d.id),
    teams,
    spotsLeft: Math.max(0, d.max_teams - teams.length - offered),
    waitlist,
    offered,
    eligibility: rulesOf(d),
    prize: divisionPrize(d, collectedCents),
  };
}

/** What this user still has to pay (nothing for waitlisted entries). */
export function owedFor(db: DB, tid: string, userId: string): OwedItem[] {
  const settings = getSettings(db, tid);
  const rows = db
    .prepare(
      `SELECT m.id AS member_id, d.name AS division, d.fee_cents FROM entry_members m
       JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
       WHERE d.tournament_id = ? AND m.user_id = ? AND m.status = 'accepted' AND e.state = 'active' AND d.status != 'drawn'`,
    )
    .all(tid, userId) as { member_id: string; division: string; fee_cents: number }[];
  const out: (OwedItem & { memberId?: string })[] = [];
  if (rows.length && settings.entryFeeCents > 0 && !entryFeePaid(db, tid, userId))
    out.push({ kind: "entry_fee", description: "Tournament entry fee", amountCents: settings.entryFeeCents });
  for (const r of rows)
    if (r.fee_cents > 0 && paidDivisionFee(db, r.member_id) === 0)
      out.push({ kind: "division_fee", description: r.division, amountCents: r.fee_cents, memberId: r.member_id });
  return out;
}

export function mine(db: DB, tid: string, user: PublicUser, provider: PaymentProvider | null = null, platformFeeCents = 0): MyRegistration {
  const rows = db
    .prepare(
      `SELECT e.*, m.role AS my_role FROM entries e JOIN entry_members m ON m.entry_id = e.id JOIN divisions d ON d.id = e.division_id
       WHERE d.tournament_id = ? AND m.user_id = ? ORDER BY e.created_at DESC`,
    )
    .all(tid, user.id) as unknown as (EntryRow & { my_role: "captain" | "partner" })[];
  const entries: MyEntry[] = rows.map((e) => {
    const d = division(db, tid, e.division_id);
    const ms = members(db, e.id);
    let waitlistPosition: number | null = null;
    if (e.state === "waitlisted") {
      const ahead = db
        .prepare("SELECT COUNT(*) AS n FROM entries WHERE division_id = ? AND state = 'waitlisted' AND (created_at < ? OR (created_at = ? AND rowid < (SELECT rowid FROM entries WHERE id = ?)))")
        .get(d.id, e.created_at, e.created_at, e.id) as { n: number };
      waitlistPosition = ahead.n + 1;
    }
    return {
      id: e.id,
      divisionId: d.id,
      division: d.name,
      state: e.state,
      confirmed: isConfirmed(db, tid, d, e),
      holdExpiresAt: e.hold_expires_at,
      offerExpiresAt: e.state === "waitlisted" ? e.offer_expires_at : null,
      isCaptain: e.my_role === "captain",
      waitlistPosition,
      members: ms.map((m) => ({
        role: m.role,
        // Someone who was only invited hasn't agreed to be linked here.
        userId: m.status === "accepted" ? m.user_id : null,
        name: userName(db, m.user_id),
        status: m.status,
        paid: memberPaid(db, tid, d, m),
        inviteEmail: m.status === "invited" ? m.invite_email : null,
      })),
      withdrawnReason: e.withdrawn_reason,
    };
  });
  const owed = owedFor(db, tid, user.id).map(({ kind, description, amountCents }) => ({ kind, description, amountCents }));
  const orders = (
    db.prepare("SELECT * FROM orders WHERE tournament_id = ? AND user_id = ? AND status != 'canceled' ORDER BY created_at DESC").all(tid, user.id) as unknown as OrderRow[]
  ).map((o) => orderView(db, o));
  const serviceFeeCents = owed.length && payoutTarget(db, tid, provider).online ? serviceFeeDue(db, tid, user.id, platformFeeCents) : 0;
  return { entries, owed, owedCents: owed.reduce((s, i) => s + i.amountCents, 0), serviceFeeCents, orders, currency: getSettings(db, tid).currency };
}

function orderView(db: DB, o: OrderRow): MyOrder {
  const items = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(o.id) as unknown as ItemRow[];
  return {
    id: o.id,
    status: o.status,
    amountCents: o.amount_cents,
    refundedCents: items.filter((i) => i.status === "refunded").reduce((s, i) => s + i.amount_cents, 0),
    createdAt: o.created_at,
    items: items.map((i) => ({ description: i.description, amountCents: i.amount_cents, status: i.status })),
  };
}

// ---- Registering -------------------------------------------------------------

function inviteLink(token: string) {
  return `/invite/${token}`;
}

function newToken() {
  return randomBytes(24).toString("base64url");
}

function alreadyInDivision(db: DB, divisionId: string, userId: string): boolean {
  return !!db
    .prepare(
      "SELECT 1 FROM entry_members m JOIN entries e ON e.id = m.entry_id WHERE e.division_id = ? AND e.state != 'withdrawn' AND m.user_id = ?",
    )
    .get(divisionId, userId);
}

export function register(
  db: DB,
  tid: string,
  user: PublicUser,
  input: { divisionId: string; partnerEmail?: string; lookingForPartner?: boolean; phone?: string },
  now = Date.now(),
): { entryId: string; state: "active" | "waitlisted"; inviteUrl: string | null } {
  return tx(db, () => {
    const settings = getSettings(db, tid);
    if (!settings.open) throw new HttpError(400, "Registration is closed.");
    const d = division(db, tid, String(input?.divisionId ?? ""));
    if (d.status !== "open") throw new HttpError(400, `${d.name} isn't taking registrations.`);
    if (alreadyInDivision(db, d.id, user.id)) throw new HttpError(409, `You're already registered for ${d.name}.`);
    const email = typeof input.partnerEmail === "string" ? input.partnerEmail.trim().toLowerCase() : "";
    if (email && (email.length > 200 || !validEmail(email))) throw new HttpError(400, "Enter a valid partner email.");
    if (email && email === user.email) throw new HttpError(400, "You can't be your own partner.");
    enforceEligibility(db, d, user.id);
    ensurePhone(db, user.id, input.phone);

    const id = randomUUID();
    // Spots held for a waitlisted team's offer aren't up for grabs.
    const state = countHeld(db, d.id) < d.max_teams ? "active" : "waitlisted";
    db.prepare("INSERT INTO entries (id, division_id, state, hold_expires_at, looking_for_partner, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      id,
      d.id,
      state,
      state === "active" ? now + settings.holdHours * HOUR : null,
      d.team_size === 2 && !email && input.lookingForPartner ? 1 : 0,
      now,
    );
    db.prepare("INSERT INTO entry_members (id, entry_id, role, user_id, status) VALUES (?, ?, 'captain', ?, 'accepted')").run(randomUUID(), id, user.id);
    let inviteUrl: string | null = null;
    if (d.team_size === 2) {
      const token = email ? newToken() : null;
      db.prepare("INSERT INTO entry_members (id, entry_id, role, invite_email, invite_token_hash, status) VALUES (?, ?, 'partner', ?, ?, ?)").run(
        randomUUID(),
        id,
        email || null,
        token ? sha256(token) : null,
        email ? "invited" : "open",
      );
      if (token) inviteUrl = inviteLink(token);
    }
    refreshConfirmations(db, tid);
    return { entryId: id, state, inviteUrl };
  });
}

function entryOf(db: DB, tid: string, entryId: string): { e: EntryRow; d: DivisionRow } {
  const e = db.prepare("SELECT * FROM entries WHERE id = ?").get(entryId) as EntryRow | undefined;
  if (!e) throw new HttpError(404, "Registration not found.");
  return { e, d: division(db, tid, e.division_id) };
}

/** Captain invites (or re-invites) a partner and gets a fresh link to share. */
export function invitePartner(db: DB, tid: string, user: PublicUser, entryId: string, emailRaw: unknown): { inviteUrl: string } {
  const { e, d } = entryOf(db, tid, entryId);
  const ms = members(db, e.id);
  const captain = ms.find((m) => m.role === "captain");
  const partner = ms.find((m) => m.role === "partner");
  if (captain?.user_id !== user.id) throw new HttpError(403, "Only the player who registered the team can invite a partner.");
  if (!partner || d.team_size !== 2) throw new HttpError(400, "This is a singles entry.");
  if (e.state === "withdrawn") throw new HttpError(400, "This registration was withdrawn.");
  if (partner.status === "accepted") throw new HttpError(400, "Your partner has already joined.");
  const email = typeof emailRaw === "string" ? emailRaw.trim().toLowerCase() : "";
  if (email && !validEmail(email)) throw new HttpError(400, "Enter a valid email or leave it blank.");
  const token = newToken();
  db.prepare("UPDATE entry_members SET status = 'invited', invite_email = ?, invite_token_hash = ? WHERE id = ?").run(email || null, sha256(token), partner.id);
  db.prepare("UPDATE entries SET looking_for_partner = 0 WHERE id = ?").run(e.id);
  return { inviteUrl: inviteLink(token) };
}

function memberByToken(db: DB, token: unknown): MemberRow {
  if (typeof token !== "string" || token.length < 10 || token.length > 100) throw new HttpError(404, "This invite link isn't valid.");
  const m = db.prepare("SELECT * FROM entry_members WHERE invite_token_hash = ?").get(sha256(token)) as MemberRow | undefined;
  if (!m || m.status !== "invited") throw new HttpError(404, "This invite link isn't valid any more. Ask your partner for a new one.");
  return m;
}

export function inviteInfo(db: DB, token: unknown, provider: PaymentProvider | null = null, platformFeeCents = 0) {
  const m = memberByToken(db, token);
  const e = db.prepare("SELECT * FROM entries WHERE id = ?").get(m.entry_id) as EntryRow;
  const d = db.prepare("SELECT * FROM divisions WHERE id = ?").get(e.division_id) as unknown as DivisionRow;
  const captain = members(db, e.id).find((x) => x.role === "captain");
  if (e.state === "withdrawn") throw new HttpError(410, "This team's registration was withdrawn.");
  const t = db.prepare("SELECT state_json FROM tournaments WHERE id = ?").get(d.tournament_id) as { state_json: string } | undefined;
  return {
    tournamentId: d.tournament_id,
    tournamentName: t ? (JSON.parse(t.state_json).name as string) : undefined,
    division: d.name,
    feeCents: d.fee_cents,
    entryFeeCents: getSettings(db, d.tournament_id).entryFeeCents,
    /** Added when the partner pays online; 0 if they can't, or have paid it. */
    serviceFeeCents: payoutTarget(db, d.tournament_id, provider).online ? platformFeeCents : 0,
    captain: userName(db, captain?.user_id ?? null),
    waitlisted: e.state === "waitlisted",
  };
}

export function acceptInvite(db: DB, user: PublicUser, token: unknown, phone?: unknown) {
  return tx(db, () => {
    const m = memberByToken(db, token);
    const e = db.prepare("SELECT * FROM entries WHERE id = ?").get(m.entry_id) as EntryRow;
    if (e.state === "withdrawn") throw new HttpError(410, "This team's registration was withdrawn.");
    const d = db.prepare("SELECT * FROM divisions WHERE id = ?").get(e.division_id) as unknown as DivisionRow;
    if (d.status === "drawn") throw new HttpError(400, "The bracket has already been drawn.");
    const captain = members(db, e.id).find((x) => x.role === "captain");
    if (captain?.user_id === user.id) throw new HttpError(400, "You can't accept your own invite. Send the link to your partner.");
    if (alreadyInDivision(db, d.id, user.id)) throw new HttpError(409, `You're already registered for ${d.name}. Withdraw that entry first.`);
    enforceEligibility(
      db,
      d,
      user.id,
      members(db, e.id)
        .filter((x) => x.id !== m.id && x.status === "accepted" && x.user_id)
        .map((x) => x.user_id!),
    );
    ensurePhone(db, user.id, phone);
    db.prepare("UPDATE entry_members SET user_id = ?, status = 'accepted', invite_token_hash = NULL WHERE id = ?").run(user.id, m.id);
    refreshConfirmations(db, d.tournament_id);
    return { tournamentId: d.tournament_id, division: d.name };
  });
}

export function declineInvite(db: DB, token: unknown) {
  const m = memberByToken(db, token);
  db.prepare("UPDATE entry_members SET status = 'open', invite_email = NULL, invite_token_hash = NULL WHERE id = ?").run(m.id);
}

// ---- Payments ------------------------------------------------------------------

export async function checkout(
  db: DB,
  tid: string,
  user: PublicUser,
  provider: PaymentProvider | null,
  baseUrl: string,
  now = Date.now(),
  platformFeeCents = 0,
): Promise<{ url: string; orderId: string }> {
  if (!provider) throw new HttpError(503, "Online payments aren't set up. Pay the director at check-in.");
  const owed = owedFor(db, tid, user.id) as (OwedItem & { memberId?: string })[];
  if (!owed.length) throw new HttpError(400, "You have nothing to pay right now.");
  // The club takes the payment on its own Stripe account; it needs finished payout setup first.
  const target = payoutTarget(db, tid, provider);
  if (!target.online) throw notOnlineError(target, "the director at check-in");
  const settings = getSettings(db, tid);
  const orderId = randomUUID();
  const fee = serviceFeeDue(db, tid, user.id, platformFeeCents);
  const total = owed.reduce((s, i) => s + i.amountCents, fee);
  tx(db, () => {
    // Only one open checkout per player: cancel older ones. (If an older one is
    // paid anyway, markOrderPaid refunds the duplicate.)
    const old = db.prepare("SELECT id FROM orders WHERE tournament_id = ? AND user_id = ? AND status = 'pending'").all(tid, user.id) as { id: string }[];
    for (const o of old) {
      db.prepare("UPDATE orders SET status = 'canceled' WHERE id = ?").run(o.id);
      db.prepare("UPDATE order_items SET status = 'void' WHERE order_id = ? AND status = 'pending'").run(o.id);
    }
    db.prepare(
      "INSERT INTO orders (id, tournament_id, user_id, amount_cents, currency, status, provider, created_at, destination_account, platform_fee_cents) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)",
    ).run(orderId, tid, user.id, total, settings.currency, provider.name, now, target.accountId, fee);
    for (const i of owed)
      db.prepare("INSERT INTO order_items (id, order_id, kind, member_id, description, amount_cents) VALUES (?, ?, ?, ?, ?, ?)").run(
        randomUUID(),
        orderId,
        i.kind,
        i.memberId ?? null,
        i.description,
        i.amountCents,
      );
    addServiceFee(db, orderId, fee);
  });
  const session = await provider.createCheckout({
    orderId,
    currency: settings.currency,
    customerEmail: user.email,
    lineItems: [...owed.map((i) => ({ name: i.description, amountCents: i.amountCents })), ...(fee > 0 ? [{ name: SERVICE_FEE_LABEL, amountCents: fee }] : [])],
    successUrl: `${baseUrl}/t/${encodeURIComponent(tid)}/register?paid=${orderId}`,
    cancelUrl: `${baseUrl}/t/${encodeURIComponent(tid)}/register?canceled=${orderId}`,
    club: { accountId: target.accountId, serviceFeeCents: fee },
  });
  db.prepare("UPDATE orders SET provider_ref = ? WHERE id = ?").run(session.providerRef, orderId);
  return { url: session.url, orderId };
}

export function getOrder(db: DB, orderId: string): OrderRow | undefined {
  return db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as OrderRow | undefined;
}

/**
 * Called when the provider confirms payment (Stripe webhook, test page, or a
 * director recording a cash payment). Safe to call more than once. Anything
 * already paid by another order is refunded automatically.
 */
export async function markOrderPaid(db: DB, orderId: string, paymentRef: string | null, provider: PaymentProvider | null, now = Date.now()): Promise<boolean> {
  const order = getOrder(db, orderId);
  if (!order || order.status === "paid") return false;
  const dupes: ItemRow[] = [];
  const league = leagueOfOrder(order.tournament_id);
  tx(db, () => {
    db.prepare("UPDATE orders SET status = 'paid', paid_at = ?, payment_ref = COALESCE(?, payment_ref) WHERE id = ?").run(now, paymentRef, orderId);
    const items = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId) as unknown as ItemRow[];
    const stillEntered = !!db
      .prepare(
        `SELECT 1 FROM entry_members m JOIN entries e ON e.id = m.entry_id JOIN divisions d ON d.id = e.division_id
         WHERE d.tournament_id = ? AND m.user_id = ? AND e.state != 'withdrawn'`,
      )
      .get(order.tournament_id, order.user_id);
    let kept = 0;
    for (const i of items.filter((x) => x.kind !== "service_fee")) {
      // Refund anything already paid, or for an entry that was withdrawn (e.g.
      // the hold expired) while the player was on the payment page.
      const entryGone =
        league !== null
          ? !inLeague(db, league, order.user_id)
          : i.kind === "entry_fee"
          ? !stillEntered
          : !!i.member_id &&
            !!db.prepare("SELECT 1 FROM entry_members m JOIN entries e ON e.id = m.entry_id WHERE m.id = ? AND e.state = 'withdrawn'").get(i.member_id);
      const already =
        league !== null
          ? leagueFeePaid(db, league, order.user_id)
          : i.kind === "entry_fee"
          ? entryFeePaid(db, order.tournament_id, order.user_id)
          : !!i.member_id && paidDivisionFee(db, i.member_id) > 0;
      if (already || entryGone) dupes.push(i);
      else {
        db.prepare("UPDATE order_items SET status = 'paid' WHERE id = ?").run(i.id);
        kept++;
      }
    }
    // The service fee goes with what was bought: nothing kept, or already paid once, and it's sent back too.
    for (const i of items.filter((x) => x.kind === "service_fee")) {
      if (!kept || paidServiceFees(db, order.tournament_id, order.user_id).length) dupes.push(i);
      else db.prepare("UPDATE order_items SET status = 'paid' WHERE id = ?").run(i.id);
    }
    if (league === null) refreshConfirmations(db, order.tournament_id);
  });
  if (dupes.length) {
    const cents = (xs: ItemRow[]) => xs.reduce((s, i) => s + i.amount_cents, 0);
    const res = await (provider ?? new NoopRefunds()).refund(paymentRef ?? order.payment_ref, cents(dupes), {
      accountId: order.destination_account,
      serviceFeeCents: cents(dupes.filter((i) => i.kind === "service_fee")),
    });
    for (const i of dupes) db.prepare("UPDATE order_items SET status = ? WHERE id = ?").run(res.ok ? "refunded" : "paid", i.id);
  }
  return true;
}

/** What goes on the emailed receipt for a paid order. */
export function receiptData(db: DB, orderId: string) {
  const o = getOrder(db, orderId);
  if (!o || o.status !== "paid") return null;
  const u = db.prepare("SELECT name, email FROM users WHERE id = ?").get(o.user_id) as { name: string; email: string } | undefined;
  if (!u) return null;
  const league = leagueOfOrder(o.tournament_id);
  const t = (
    league !== null
      ? db.prepare("SELECT name FROM leagues WHERE id = ?").get(league)
      : db.prepare("SELECT json_extract(state_json, '$.name') AS name FROM tournaments WHERE id = ?").get(o.tournament_id)
  ) as { name: string } | undefined;
  const state =
    league !== null ? (db.prepare("SELECT state FROM leagues WHERE id = ?").get(league) as { state: string } | undefined)?.state : undefined;
  const timeZone = league !== null ? stateTimeZone(state) : timeZoneOf(loadTournament(db, o.tournament_id)?.state ?? {});
  const items = db.prepare("SELECT description, amount_cents, status FROM order_items WHERE order_id = ? ORDER BY rowid").all(orderId) as {
    description: string;
    amount_cents: number;
    status: string;
  }[];
  return {
    to: u.email,
    name: u.name,
    tournamentId: o.tournament_id,
    timeZone,
    tournament: t?.name ?? (league !== null ? "your league" : "your tournament"),
    orderId: o.id,
    paidAt: o.paid_at ?? Date.now(),
    currency: o.currency,
    method: o.provider === "manual" ? (league !== null ? "Paid to the organizer" : "Paid at the desk") : o.provider === "test" ? "Test payment" : "Card",
    items: items.map((i) => ({ description: i.description, amountCents: i.amount_cents, refunded: i.status === "refunded" })),
  };
}

class NoopRefunds {
  async refund() {
    return { ok: true as const };
  }
}

export function cancelOrder(db: DB, orderId: string) {
  db.prepare("UPDATE orders SET status = 'canceled' WHERE id = ? AND status = 'pending'").run(orderId);
  db.prepare("UPDATE order_items SET status = 'void' WHERE order_id = ? AND status = 'pending'").run(orderId);
}

/** Director records an at-the-desk payment for one member's outstanding fees. */
export async function recordManualPayment(db: DB, tid: string, memberId: string): Promise<string> {
  const m = db.prepare("SELECT * FROM entry_members WHERE id = ?").get(memberId) as MemberRow | undefined;
  if (!m?.user_id) throw new HttpError(400, "That spot has no player yet.");
  const owed = (owedFor(db, tid, m.user_id) as (OwedItem & { memberId?: string })[]).filter(
    (i) => i.kind === "entry_fee" || i.memberId === memberId,
  );
  if (!owed.length) throw new HttpError(400, "Nothing is owed for this player.");
  const orderId = randomUUID();
  tx(db, () => {
    db.prepare("INSERT INTO orders (id, tournament_id, user_id, amount_cents, currency, status, provider, created_at) VALUES (?, ?, ?, ?, ?, 'pending', 'manual', ?)").run(
      orderId,
      tid,
      m.user_id,
      owed.reduce((s, i) => s + i.amountCents, 0),
      getSettings(db, tid).currency,
      Date.now(),
    );
    for (const i of owed)
      db.prepare("INSERT INTO order_items (id, order_id, kind, member_id, description, amount_cents) VALUES (?, ?, ?, ?, ?, ?)").run(
        randomUUID(),
        orderId,
        i.kind,
        i.memberId ?? null,
        `${i.description} (paid at desk)`,
        i.amountCents,
      );
  });
  await markOrderPaid(db, orderId, null, null);
  return orderId;
}

/**
 * Refunds one paid item the way the money came. If that leaves the player with
 * nothing else paid online for this event, Ordinal's service fee goes back too.
 */
export async function refundItem(db: DB, item: ItemRow, provider: PaymentProvider | null): Promise<{ refundedCents: number; error: string | null }> {
  const order = getOrder(db, item.order_id)!;
  const markRefunded = (id: string) => db.prepare("UPDATE order_items SET status = 'refunded', refunded_at = ? WHERE id = ?").run(Date.now(), id);
  if (order.provider === "manual") {
    markRefunded(item.id); // cash: the organizer hands it back
    return { refundedCents: item.amount_cents, error: null };
  }
  if (!provider || provider.name !== order.provider) return { refundedCents: 0, error: `Can't refund a ${order.provider} payment with the current payment setup.` };

  const othersPaid = db
    .prepare(
      `SELECT 1 FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.tournament_id = ? AND o.user_id = ? AND o.provider != 'manual' AND i.kind != 'service_fee' AND i.status = 'paid' AND i.id != ? LIMIT 1`,
    )
    .get(order.tournament_id, order.user_id, item.id);
  const fees = othersPaid ? [] : paidServiceFees(db, order.tournament_id, order.user_id);
  // Usually the fee is on the same payment, so it's one refund on the player's card.
  const same = fees.filter((f) => f.order_id === order.id);
  const feeCents = same.reduce((s, f) => s + f.amount_cents, 0);
  const res = await provider.refund(order.payment_ref, item.amount_cents + feeCents, { accountId: order.destination_account, serviceFeeCents: feeCents });
  if (!res.ok) return { refundedCents: 0, error: res.error };
  for (const id of [item.id, ...same.map((f) => f.id)]) markRefunded(id);
  let refundedCents = item.amount_cents + feeCents;
  let error: string | null = null;
  // Paid with an earlier order (they added a division later).
  for (const f of fees.filter((x) => x.order_id !== order.id)) {
    const o = getOrder(db, f.order_id)!;
    const r = await provider.refund(o.payment_ref, f.amount_cents, { accountId: o.destination_account, serviceFeeCents: f.amount_cents });
    if (!r.ok) error = `The ${SERVICE_FEE_LABEL} wasn't refunded: ${r.error}`;
    else {
      markRefunded(f.id);
      refundedCents += f.amount_cents;
    }
  }
  return { refundedCents, error };
}

// ---- Withdrawing -----------------------------------------------------------------

export function refundsAllowed(db: DB, tid: string, d: DivisionRow, now: number) {
  const s = getSettings(db, tid);
  return d.status !== "drawn" && (s.refundUntil === null || now <= s.refundUntil);
}

/**
 * Withdraws an entry. Returns refund problems (if any) so they can be shown.
 * `byDirector` lets a director withdraw any entry and choose whether to refund.
 */
export async function withdraw(
  db: DB,
  tid: string,
  user: PublicUser,
  entryId: string,
  opts: { byDirector: boolean; refund?: boolean; reason?: string },
  provider: PaymentProvider | null,
  now = Date.now(),
): Promise<{ refundedCents: number; errors: string[] }> {
  const { e, d } = entryOf(db, tid, entryId);
  if (e.state === "withdrawn") throw new HttpError(400, "Already withdrawn.");
  if (d.status === "drawn") throw new HttpError(400, "The bracket has been drawn. Ask the director to withdraw you.");
  const ms = members(db, e.id);
  if (!opts.byDirector && !ms.some((m) => m.user_id === user.id && m.status === "accepted"))
    throw new HttpError(403, "You can only withdraw your own registrations.");

  const refund = opts.byDirector ? opts.refund !== false : refundsAllowed(db, tid, d, now);
  db.prepare(`UPDATE entries SET state = 'withdrawn', hold_expires_at = NULL, ${CLEAR_OFFER}, withdrawn_reason = ? WHERE id = ?`).run(
    (opts.reason ?? (opts.byDirector ? "Withdrawn by director" : `Withdrawn by ${user.name}`)).slice(0, 200),
    e.id,
  );
  db.prepare("UPDATE entry_members SET invite_token_hash = NULL WHERE entry_id = ?").run(e.id);

  let refundedCents = 0;
  const errors: string[] = [];
  if (refund) {
    for (const m of ms) {
      const items = db.prepare("SELECT * FROM order_items WHERE member_id = ? AND status = 'paid'").all(m.id) as unknown as ItemRow[];
      // Entry fee too, if this player has no other active entries left
      if (m.user_id) {
        const stillIn = db
          .prepare(
            `SELECT 1 FROM entry_members x JOIN entries y ON y.id = x.entry_id JOIN divisions z ON z.id = y.division_id
             WHERE z.tournament_id = ? AND x.user_id = ? AND y.state != 'withdrawn'`,
          )
          .get(tid, m.user_id);
        if (!stillIn)
          items.push(
            ...(db
              .prepare(
                "SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.tournament_id = ? AND o.user_id = ? AND oi.kind = 'entry_fee' AND oi.status = 'paid'",
              )
              .all(tid, m.user_id) as unknown as ItemRow[]),
          );
      }
      for (const i of items) {
        const r = await refundItem(db, i, provider);
        if (r.error) errors.push(r.error);
        refundedCents += r.refundedCents;
      }
    }
  }
  promoteWaitlist(db, tid, d.id, now);
  return { refundedCents, errors };
}

/** Background job: release expired holds and offer spots to the waitlist. */
export async function expireHolds(db: DB, tid: string, provider: PaymentProvider | null, now = Date.now()): Promise<number> {
  refreshConfirmations(db, tid);
  const expired = db
    .prepare(
      `SELECT e.id FROM entries e JOIN divisions d ON d.id = e.division_id
       WHERE d.tournament_id = ? AND d.status != 'drawn' AND e.state = 'active' AND e.hold_expires_at IS NOT NULL AND e.hold_expires_at < ?`,
    )
    .all(tid, now) as { id: string }[];
  for (const { id } of expired) {
    await withdraw(db, tid, { id: "system", email: "", name: "system" }, id, { byDirector: true, refund: true, reason: "Hold expired before the team was complete and paid" }, provider, now);
  }
  // Offers nobody claimed in time: off the waitlist, and the spot goes to the next team.
  const lapsed = db
    .prepare(
      `SELECT e.id FROM entries e JOIN divisions d ON d.id = e.division_id
       WHERE d.tournament_id = ? AND d.status != 'drawn' AND e.state = 'waitlisted' AND e.offer_expires_at IS NOT NULL AND e.offer_expires_at < ?`,
    )
    .all(tid, now) as { id: string }[];
  for (const { id } of lapsed) {
    await withdraw(db, tid, { id: "system", email: "", name: "system" }, id, { byDirector: true, refund: false, reason: "Didn't claim the open spot in time" }, provider, now);
  }
  return expired.length + lapsed.length;
}

// ---- Director view & draw ---------------------------------------------------------

export function adminView(db: DB, tid: string, provider: PaymentProvider | null): RegistrationAdmin {
  const divs = db.prepare("SELECT * FROM divisions WHERE tournament_id = ? ORDER BY created_at").all(tid) as unknown as DivisionRow[];
  const divisions: AdminDivision[] = divs.map((d) => {
    const es = db.prepare("SELECT * FROM entries WHERE division_id = ? ORDER BY state = 'withdrawn', state = 'waitlisted', COALESCE(seed, 9999), created_at, rowid").all(d.id) as unknown as EntryRow[];
    let collected = 0;
    const tags = ratingTags(db);
    const kind = kindForTeamSize(d.team_size);
    // Flag players who don't meet the rules as they stand now (ratings move, rules can change).
    const rules = rulesOf(d);
    const asOf = ageDate(db, tid);
    const problemFor = (userId: string | null) => (hasRules(rules) && userId ? playerProblem(rules, factsFor(db, userId, d.team_size, tags), asOf) : null);
    const entries: AdminEntry[] = es.map((e) => ({
      id: e.id,
      state: e.state,
      confirmed: isConfirmed(db, tid, d, e),
      holdExpiresAt: e.hold_expires_at,
      offerExpiresAt: e.state === "waitlisted" ? e.offer_expires_at : null,
      createdAt: e.created_at,
      seed: e.seed,
      withdrawnReason: e.withdrawn_reason,
      members: members(db, e.id).map((m) => {
        const u = m.user_id ? (db.prepare("SELECT name, email FROM users WHERE id = ?").get(m.user_id) as { name: string; email: string }) : null;
        const paidCents = paidDivisionFee(db, m.id);
        collected += paidCents;
        return {
          memberId: m.id,
          role: m.role,
          userId: m.user_id,
          name: u?.name ?? null,
          ors: tags.user(m.user_id, kind),
          dupr: m.user_id ? factsFor(db, m.user_id, d.team_size, tags).dupr : null,
          email: u?.email ?? m.invite_email,
          // Only for players signed up for this tournament: on a team (or the waitlist) and not withdrawn.
          phone: m.user_id && m.status === "accepted" && e.state !== "withdrawn" ? phoneOf(db, m.user_id) : null,
          ineligible: e.state === "withdrawn" ? null : problemFor(m.user_id),
          status: m.status,
          paid: memberPaid(db, tid, d, m),
          paidCents,
        };
      }),
    }));
    const active = entries.filter((e) => e.state === "active");
    const teams = active.map((e) => ({
      names: e.members.filter((m) => m.status === "accepted").map((m) => m.name ?? "Player"),
      people: e.members.filter((m) => m.status === "accepted").map((m) => ({ userId: m.userId })),
      ratings: e.members.filter((m) => m.status === "accepted").map((m) => m.ors ?? null),
      confirmed: e.confirmed,
      needsPartner: d.team_size === 2 && e.members.some((m) => m.status !== "accepted"),
    }));
    return {
      ...publicDivision(d, teams, entries.filter((e) => e.state === "waitlisted").length, entries.filter((e) => e.offerExpiresAt !== null).length, divisionCollected(db, d.id)),
      format: JSON.parse(d.format_json),
      entries,
      collectedCents: collected,
    };
  });
  const money = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN oi.status IN ('paid','refunded') THEN oi.amount_cents END), 0) AS taken,
              COALESCE(SUM(CASE WHEN oi.status = 'refunded' THEN oi.amount_cents END), 0) AS refunded
       FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.tournament_id = ? AND oi.kind != 'service_fee'`,
    )
    .get(tid) as { taken: number; refunded: number };
  return {
    settings: getSettings(db, tid),
    divisions,
    collectedCents: money.taken - money.refunded,
    refundedCents: money.refunded,
    feesCents: feesKept(db, tid),
    payments: provider?.name ?? "off",
    payout: (() => {
      const t = payoutTarget(db, tid, provider);
      return t.club ? { club: t.club.name, state: t.club.state } : null;
    })(),
  };
}

export function setSeeds(db: DB, tid: string, divisionId: string, entryIds: unknown) {
  division(db, tid, divisionId);
  if (!Array.isArray(entryIds)) throw new HttpError(400, "Invalid seed order.");
  tx(db, () => {
    entryIds.forEach((id, i) => {
      if (typeof id === "string") db.prepare("UPDATE entries SET seed = ? WHERE id = ? AND division_id = ?").run(i + 1, id, divisionId);
    });
  });
}

/**
 * Seeds a division's active teams by combined rating (best first). Teams with
 * an unrated player or an open spot go last, in their current order.
 */
export function autoSeed(db: DB, tid: string, divisionId: string, source: unknown): { seeded: number; unrated: number } {
  const d = division(db, tid, divisionId);
  if (d.status === "drawn") throw new HttpError(400, "This division is already drawn.");
  if (source !== "ors" && source !== "dupr" && source !== "either") throw new HttpError(400, "Choose ORS, DUPR or either.");
  const es = db.prepare("SELECT * FROM entries WHERE division_id = ? AND state = 'active' ORDER BY COALESCE(seed, 9999), created_at, rowid").all(d.id) as unknown as EntryRow[];
  const tags = ratingTags(db);
  const teams: SeedTeam[] = es.map((e) => {
    const ms = members(db, e.id);
    const players = Array.from({ length: d.team_size }, (_, i) => {
      const m = ms[i];
      if (!m || m.status !== "accepted" || !m.user_id) return null;
      const f = factsFor(db, m.user_id, d.team_size, tags);
      return { ors: f.ors, dupr: f.dupr };
    });
    return { id: e.id, players };
  });
  const { order, unrated } = rankTeams(teams, source);
  setSeeds(db, tid, divisionId, order);
  return { seeded: order.length, unrated };
}

/**
 * Turns a division's confirmed teams into a bracket. Players get profiles in
 * the tournament linked to their accounts, so they can score immediately.
 */
export function drawDivision(db: DB, tid: string, divisionId: string, now = Date.now()): Applied & { eventId: string; teams: number } {
  const d = division(db, tid, divisionId);
  if (d.status === "drawn") throw new HttpError(400, "Already drawn.");
  const fmt = JSON.parse(d.format_json) as DivisionFormat;
  const es = (db.prepare("SELECT * FROM entries WHERE division_id = ? AND state = 'active' ORDER BY COALESCE(seed, 9999), created_at, rowid").all(d.id) as unknown as EntryRow[]).filter(
    (e) => isConfirmed(db, tid, d, e),
  );
  if (es.length < 2) throw new HttpError(400, "At least 2 confirmed teams are needed to draw a bracket.");
  const usesPools = fmt.format === "pools_se" || fmt.format === "pools_de";
  if (usesPools && es.length < (fmt.pools ?? 2) * 2) throw new HttpError(400, `${fmt.pools} pools need at least ${(fmt.pools ?? 2) * 2} confirmed teams.`);

  const teamUsers = es.map((e) => members(db, e.id).map((m) => m.user_id!));
  const eventId = divisionEventId(d.id);
  const playerFor = new Map<string, string>();
  const newPlayers: Player[] = [];
  const loaded = loadTournament(db, tid);
  if (!loaded) throw new HttpError(404, "Tournament not found.");
  const today = venueDay(loaded.state, now);
  for (const uid of teamUsers.flat()) {
    const existing = linkedPlayerId(db, tid, uid);
    if (existing) playerFor.set(uid, existing);
    else {
      const pid = `u-${uid.slice(0, 8)}`;
      playerFor.set(uid, pid);
      const here = earlyCheckIn(db, tid, uid, today); // checked in before the draw
      newPlayers.push({ id: pid, name: userName(db, uid) ?? "Player", ...(here ? { checkedInAt: here } : {}) });
    }
  }
  const out = mutateTournament(
    db,
    tid,
    (s) => {
      if (s.events.some((e) => e.id === eventId)) throw new HttpError(409, "That bracket already exists.");
      const next = addEvent(
        addPlayers(s, newPlayers.filter((p) => !s.players[p.id])),
        { id: eventId, name: d.name, startsAt: d.call_from ? venueLabel(db, tid, d.call_from) : d.starts_at, ...fmt, callFrom: d.call_from },
        teamUsers.map((us) => us.map((u) => playerFor.get(u)!)),
      );
      // Moneyball: freeze the pool on the bracket as it stands now.
      const prize = divisionPrize(d, divisionCollected(db, d.id));
      if (!prize) return next;
      const frozen = { currency: getSettings(db, tid).currency, poolCents: prize.poolCents, payouts: prize.payouts };
      return { ...next, events: next.events.map((ev) => (ev.id === eventId ? { ...ev, prize: frozen } : ev)) };
    },
    now,
  );
  for (const [uid, pid] of playerFor) if (!linkedPlayerId(db, tid, uid)) linkPlayer(db, tid, pid, uid);
  db.prepare("UPDATE divisions SET status = 'drawn', event_id = ? WHERE id = ?").run(eventId, d.id);
  return { ...out, eventId, teams: es.length };
}

/** Director override: give a waitlisted team a spot even if the division is full. */
export function promoteEntry(db: DB, tid: string, entryId: string, now = Date.now()) {
  const { e, d } = entryOf(db, tid, entryId);
  if (e.state !== "waitlisted") throw new HttpError(400, "Only waitlisted teams can be promoted.");
  if (d.status === "drawn") throw new HttpError(400, "The bracket has already been drawn.");
  db.prepare(`UPDATE entries SET state = 'active', hold_expires_at = ?, ${CLEAR_OFFER} WHERE id = ?`).run(now + getSettings(db, tid).holdHours * HOUR, e.id);
  if (countHeld(db, d.id) > d.max_teams) db.prepare("UPDATE divisions SET max_teams = ? WHERE id = ?").run(countHeld(db, d.id), d.id);
  refreshConfirmations(db, tid);
}

/** Director gives an unconfirmed team another full hold period (or a waitlisted team more time to claim its offer). */
export function extendHold(db: DB, tid: string, entryId: string, now = Date.now()) {
  const { e } = entryOf(db, tid, entryId);
  if (e.state === "waitlisted" && e.offer_expires_at !== null) {
    db.prepare("UPDATE entries SET offer_expires_at = ? WHERE id = ?").run(now + Math.max(1, getSettings(db, tid).offerHours) * HOUR, e.id);
    return;
  }
  if (e.state !== "active" || e.hold_expires_at === null) throw new HttpError(400, "This team isn't on a hold.");
  db.prepare("UPDATE entries SET hold_expires_at = ? WHERE id = ?").run(now + getSettings(db, tid).holdHours * HOUR, e.id);
}
