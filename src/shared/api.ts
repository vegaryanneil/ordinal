// Types shared by the web app and the server.
import type { Address } from "./address";
import type { TournamentFlyer } from "./media";
import type { Eligibility } from "./eligibility";
import type { FormatKind } from "../engine/formats";
import type { MatchExplanation } from "./ors";
import type { PrizeConfig } from "./prize";
import type { GameScore, Id, ScoringRules, Settings, TournamentState } from "../engine/types";
import type { SiteRole, StaffRole, TournamentRole } from "./permissions";
import type { ClubRole } from "./clubs";
export type { Permission, SiteRole, StaffRole, TournamentRole } from "./permissions";

export interface NewEventInput {
  name: string;
  startsAt: string;
  format: FormatKind;
  rules: ScoringRules;
  playoffRules?: ScoringRules;
  pools?: number;
  advancePerPool?: number;
  thirdPlace?: boolean;
  gfReset?: boolean;
  doubleRoundRobin?: boolean;
  /** Courts open at (ms since epoch); null/absent = matches can be called right away. */
  callFrom?: number | null;
  /** Court block: the only courts this bracket uses. Absent/empty = any court. */
  courtIds?: Id[];
  /** One entry per team, best seed first; each is the players' names. */
  teams: string[][];
}

export type ClientAction =
  | { type: "submitScore"; matchId: Id; games: GameScore[] }
  | { type: "confirmScore"; matchId: Id }
  | { type: "disputeScore"; matchId: Id; note: string }
  | { type: "clearResult"; matchId: Id }
  | { type: "assignCourt"; matchId: Id; courtId: Id }
  | { type: "unassignCourt"; matchId: Id }
  /** Drag and drop: put a match on a court, swapping with or bumping what's there. */
  | { type: "placeOnCourt"; matchId: Id; courtId: Id }
  | { type: "setCourtAvailable"; courtId: Id; available: boolean }
  | { type: "updateSettings"; settings: Partial<Settings> }
  | { type: "dispatchNow" }
  | { type: "createEvent"; input: NewEventInput }
  | { type: "removeEvent"; eventId: Id }
  | { type: "setEventSchedule"; eventId: Id; /** Opens the bracket now, whatever its start time was. */ startNow?: boolean; callFrom?: number | null; paused?: boolean; courtIds?: Id[] | null }
  | { type: "simulateOnCourt" }
  | { type: "updateTournament"; input: Partial<TournamentInput> }
  | { type: "resetDemo" }
  | { type: "checkIn"; playerIds: Id[]; checkedIn: boolean }
  | { type: "resetCheckIns" };

export interface PublicUser {
  id: Id;
  email: string;
  name: string;
  /** Has confirmed their email address (absent on system users). */
  emailVerified?: boolean;
}

export interface Me {
  user: PublicUser | null;
  /** Browsing as a guest ("Continue as a guest"); false when signed in. Only /api/me sets it. */
  guest?: boolean;
  /** Site-wide role (owner / may create tournaments). */
  siteRole: SiteRole;
  /** Their strongest role in the current tournament (owner = site owner). */
  role: TournamentRole;
  /** Every role they hold in the current tournament; what they can do adds up. */
  roles: Exclude<TournamentRole, null>[];
  /** Owner, director or co-director here: runs the whole day. */
  isDirector: boolean;
  /** Runs events anywhere: site owner or Tournament Director, any club role, or staff of any tournament. Shows the director guide. */
  runsEvents?: boolean;
  playerId: Id | null;
  /** Clubs the signed-in user belongs to. */
  clubs?: MyClub[];
  /** The club hosting the current tournament (for its branding). */
  club?: ClubBrand | null;
  /** Site owners only: Tournament Director applications waiting for an answer. */
  pendingApplications?: number;
  /** Site owners only: profile photos to approve or that were reported. */
  photosWaiting?: number;
  /** How this site sends email: "resend" (real), "outbox" (test inbox at /dev/mail) or null (off). */
  mail?: "resend" | "outbox" | null;
  /** Can this site send texts? If not, sign-up doesn't ask people to agree to them. */
  texts?: boolean;
}

export interface StateMessage {
  type: "state";
  tournamentId: Id;
  version: number;
  state: TournamentState;
}

export type ActionResponse = { ok: true; version: number; state: TournamentState; message?: string } | { ok: false; error: string };

export interface PlayerRosterEntry {
  playerId: Id;
  name: string;
  claimCode: string;
  claimedBy: string | null;
}

/** The demo tournament seeded on first start (old single-tournament links redirect here). */
export const DEMO_TOURNAMENT_ID = "winter-smash";


export interface BracketSignup {
  id: Id;
  name: string;
  /** 1 for singles, 2 for doubles. */
  teamSize: number;
  players: number;
  /** How many teams (or single players) are in it. */
  teamCount: number;
  /**
   * The teams (or single players), in seed or sign-up order. Only from
   * GET /api/tournaments/:tid/signups; the tournament list leaves them out.
   */
  teams?: { names: string[]; people?: PersonRef[]; ratings?: OrsTag[]; needsPartner: boolean }[];
  /** drawn = a bracket with teams; open / closed = a division still taking (or done taking) registrations. */
  status: "drawn" | "open" | "closed";
}

/** A tournament on the landing page's "Open for registration" teaser (public, no account needed). */
export type LandingTournament = Pick<TournamentSummary, "id" | "name" | "dates" | "venue" | "address" | "brackets" | "players">;

export interface TournamentSummary {
  id: Id;
  name: string;
  venue: string;
  /** Null on tournaments made before addresses were required, until a director adds one. */
  address: Address | null;
  /** Where its days and times are, e.g. "America/Chicago". */
  timeZone: string;
  /** The directors' flyer, shown on the tournament's card in lists. */
  flyer: TournamentFlyer | null;
  dates: string;
  /** First and last day of play ("YYYY-MM-DD"), or null if not set. */
  startDate: string | null;
  endDate: string | null;
  /** The signed-in user plays here: a linked player profile or a registration that hasn't been withdrawn. */
  entered: boolean;
  courts: number;
  brackets: number;
  /** People signed up across every bracket, each counted once. */
  players: number;
  /** Players signed up in each bracket: drawn brackets, then divisions still registering that have teams. */
  bracketSignups: BracketSignup[];
  /** Signed-in user's own role here (director, co_director or player); site owners see null unless also assigned. */
  role: Exclude<TournamentRole, "owner">;
  /** The club hosting it, if any. */
  club: ClubBrand | null;
  registrationOpen: boolean;
  isDemo: boolean;
  createdAt: number;
}

// ---- Ordinal Rating System ----

export type RatingKind = "doubles" | "singles";

export interface OrsSummary {
  rating: number;
  /** 1–100: how much to trust the rating right now (drops with time off). */
  reliability: number;
  /** Reliability under 60%. */
  provisional: boolean;
  /** Matches that counted. */
  matches: number;
  /** Still placing: how many placement matches are played (shows as NR until done). null once placed. */
  placement: { played: number; of: number } | null;
  lastPlayedAt: number | null;
  /** ± uncertainty in rating points right now (grows with time off). */
  deviation: number;
  /** From volatility: "moving" = results have been surprising, so the rating is adapting faster; "steady" = consistent. */
  trend: "moving" | "normal" | "steady";
}

/** Who a name is, so it can link to their profile: their account, or (no account) their player page in a tournament. */
export interface PersonRef {
  userId: Id | null;
  /** Only when there's no account. */
  playerId?: Id;
  tournamentId?: Id;
}

/** The accounts behind a tournament's players, by player id. */
export type PlayerAccounts = Record<Id, { userId: Id; isPublic: boolean }>;

/** A rating to show next to a name; null = not rated yet. */
export type OrsTag = { rating: number; provisional: boolean } | null;

export interface PlayerRatings {
  doubles: OrsSummary | null;
  singles: OrsSummary | null;
  /** Linked to an account (rating follows them between tournaments); otherwise a guest rating for this tournament. */
  linked: boolean;
}

export interface OrsHistoryEntry {
  kind: RatingKind;
  tournamentId: Id;
  matchId: Id;
  at: number;
  before: number;
  after: number;
  change: number;
  counted: boolean;
  /** Why it didn't count: "no_points". */
  reason: string | null;
  partner: string | null;
  opponents: string;
  /** The same people one by one, so each name can link to a profile. */
  people?: { partner: (PersonRef & { name: string }) | null; opponents: (PersonRef & { name: string })[] };
  score: string;
  won: boolean;
  tournament: string;
  event: string;
  /** Side ratings (average for doubles) going in. */
  mySide: number;
  theirSide: number;
  /** Expected outcome (0–1): mostly share of points, partly the win. */
  expected: number;
  /** Everything that went into the change (null for matches rated before explanations existed). */
  why: MatchExplanation | null;
  /** Placement matches (a new player's first few): which one, and the rating it showed. */
  placement?: { match: number; of: number; performance: number } | null;
}

/** Match alerts by email and text, from the Account page. */
export interface NotifySettings {
  email: { available: boolean; on: boolean; address: string; verified: boolean };
  /**
   * phone: the number on file (formatted), confirmed or not; phoneConfirmed: checked with a texted code.
   * wantsTexts: asked for texts (at sign-up or here). pendingPhone: waiting for its texted code.
   */
  sms: { available: boolean; on: boolean; phone: string | null; phoneConfirmed: boolean; wantsTexts: boolean; pendingPhone: string | null };
}

/** The ORS page: one kind's full history, oldest first. */
export interface OrsHistoryPage {
  kind: RatingKind;
  current: OrsSummary | null;
  /** Self-reported DUPR this rating started from, if any. */
  startingDupr: number | null;
  matches: OrsHistoryEntry[];
}

export interface RatingsMe {
  /** Self-reported DUPR, used as the ORS starting point. */
  dupr: { id: string | null; doubles: number | null; singles: number | null };
  /** "YYYY-MM-DD", self-reported; checked against divisions' age limits. */
  birthDate: string | null;
  /** Null = prefer not to say. Checked against men's and women's divisions. */
  gender: "male" | "female" | null;
  /** Your mobile number on file (formatted); signing up for events needs one. */
  phone: string | null;
  doubles: OrsSummary | null;
  singles: OrsSummary | null;
  history: OrsHistoryEntry[];
}

export interface TournamentInput {
  name: string;
  venue: string;
  /** Required when creating; when editing, leave it out to keep the current one. */
  address?: Address;
  /** One of TIME_ZONES; left out, it comes from the address. */
  timeZone?: string;
  /** Free-text dates; replaced by a formatted range when startDate is given. */
  dates: string;
  /** "YYYY-MM-DD"; "" clears it. */
  startDate?: string;
  endDate?: string;
  courts: number;
}

export interface DirectorEntry {
  userId: Id;
  name: string;
  email: string;
  /** Their strongest role here. */
  role: StaffRole;
  roles: StaffRole[];
  /** Their roles come from the hosting club (managed on the club page, not here). */
  viaClub?: boolean;
}

/** A user as the site owner sees them. */
export interface AdminUser {
  id: Id;
  name: string;
  email: string;
  siteRole: SiteRole;
  createdAt: number;
  clubs: { slug: string; name: string; roles: ClubRole[] }[];
  tournaments: { id: Id; name: string; role: Exclude<TournamentRole, "owner" | null> }[];
}

// ---- Registration & payments ----------------------------------------------

export type DivisionStatus = "open" | "closed" | "drawn";

/** Format settings a division will use when its bracket is drawn. */
export interface DivisionFormat {
  format: FormatKind;
  rules: ScoringRules;
  playoffRules?: ScoringRules;
  pools?: number;
  advancePerPool?: number;
  thirdPlace?: boolean;
  gfReset?: boolean;
  doubleRoundRobin?: boolean;
}

export interface RegistrationSettings {
  open: boolean;
  entryFeeCents: number;
  currency: string;
  /** ms since epoch; null = refunds allowed until the bracket is drawn */
  refundUntil: number | null;
  holdHours: number;
  /** Hours a waitlisted team has to claim an open spot; 0 = spots go straight to the next team. */
  offerHours: number;
}

export interface PublicTeam {
  names: string[];
  /** Who each name is. */
  people?: PersonRef[];
  /** ORS for each name (doubles or singles, to match the division). */
  ratings?: OrsTag[];
  confirmed: boolean;
  needsPartner: boolean;
}

export interface PublicDivision {
  id: Id;
  name: string;
  teamSize: 1 | 2;
  feeCents: number;
  maxTeams: number;
  startsAt: string;
  formatLabel: string;
  /** Courts open at (ms); copied to the bracket when it's drawn. */
  callFrom: number | null;
  status: DivisionStatus;
  eventId: Id | null;
  /** Follow this id to follow the division: it becomes the bracket's id when drawn. */
  followId: Id;
  teams: PublicTeam[];
  spotsLeft: number;
  waitlist: number;
  /** Spots held open for waitlisted teams that were offered one. */
  offered: number;
  /** Skill / age limits; null = anyone may register. */
  eligibility: Eligibility | null;
  /** Moneyball: prize money from the division fees; null = none. */
  prize: DivisionPrize | null;
}

export interface DivisionPrize extends PrizeConfig {
  /** Pool from the fees paid so far (frozen once drawn). */
  poolCents: number;
  /** The pool if every spot fills and pays. */
  fullPoolCents: number;
  /** poolCents split by place: 1st, 2nd, 3rd. */
  payouts: number[];
}

export interface RegistrationOverview {
  settings: RegistrationSettings;
  divisions: PublicDivision[];
  /** "Players needing partners" */
  needPartners: { divisionId: Id; division: string; name: string; userId: Id | null }[];
  /** off = players can't pay online for this event (no club, or its Stripe setup isn't finished). */
  payments: "stripe" | "test" | "off";
  /** Ordinal's service fee per player on online payments; 0 when they're off. */
  serviceFeeCents: number;
}

export type MemberStatus = "accepted" | "invited" | "open";

export interface MyEntry {
  id: Id;
  divisionId: Id;
  division: string;
  state: "active" | "waitlisted" | "withdrawn";
  confirmed: boolean;
  holdExpiresAt: number | null;
  /** Waitlisted and offered an open spot: claim it before this (ms). */
  offerExpiresAt: number | null;
  isCaptain: boolean;
  waitlistPosition: number | null;
  members: { role: "captain" | "partner"; userId: Id | null; name: string | null; status: MemberStatus; paid: boolean; inviteEmail: string | null }[];
  withdrawnReason: string | null;
}

export interface OwedItem {
  kind: "entry_fee" | "division_fee";
  description: string;
  amountCents: number;
}

export interface MyOrder {
  id: Id;
  status: "pending" | "paid" | "canceled";
  amountCents: number;
  refundedCents: number;
  createdAt: number;
  items: { description: string; amountCents: number; status: string }[];
}

export interface MyRegistration {
  entries: MyEntry[];
  owed: OwedItem[];
  /** The event's own fees; what to pay at the desk. */
  owedCents: number;
  /** Added if they pay what they owe online. 0 = already paid, or can't pay online. */
  serviceFeeCents: number;
  orders: MyOrder[];
  currency: string;
}

/** Whether an account can be deleted now, and if not, what to do first. */
export interface AccountDeletionCheck {
  blockers: string[];
}

export interface AdminMember {
  /** ORS for the division's kind; null = not rated yet. */
  ors?: OrsTag;
  /** Self-reported DUPR for the division's kind; null = none. */
  dupr?: number | null;
  /** Doesn't meet the division's rules as they stand now (ratings move; rules can change). */
  ineligible?: string | null;
  memberId: Id;
  role: "captain" | "partner";
  userId: Id | null;
  name: string | null;
  email: string | null;
  /** Mobile number, shown only for players signed up for this tournament (not invited or withdrawn). */
  phone: string | null;
  status: MemberStatus;
  paid: boolean;
  paidCents: number;
}

export interface AdminEntry {
  id: Id;
  state: "active" | "waitlisted" | "withdrawn";
  confirmed: boolean;
  holdExpiresAt: number | null;
  offerExpiresAt: number | null;
  createdAt: number;
  seed: number | null;
  members: AdminMember[];
  withdrawnReason: string | null;
}

export interface AdminDivision extends PublicDivision {
  format: DivisionFormat;
  entries: AdminEntry[];
  collectedCents: number;
}

export interface RegistrationAdmin {
  settings: RegistrationSettings;
  divisions: AdminDivision[];
  collectedCents: number;
  refundedCents: number;
  /** Ordinal's service fees from online payments. Players pay them on top, so they aren't in the amounts above. */
  feesCents: number;
  payments: "stripe" | "test" | "off";
  /** The club that takes online payments and whether it's ready; null = no club, so players pay at the desk. */
  payout: { club: string; state: PayoutState } | null;
}

export interface NewDivisionInput {
  name: string;
  teamSize: 1 | 2;
  feeCents: number;
  maxTeams: number;
  startsAt: string;
  callFrom?: number | null;
  format: DivisionFormat;
  /** Skill / age limits; null = anyone. */
  eligibility?: Eligibility | null;
}

/** Ordinal's service fee: once per player per tournament or league season, added when they pay online. */
export const SERVICE_FEE_CENTS = 500;
export const SERVICE_FEE_LABEL = "Ordinal service fee";

export function formatMoney(cents: number, currency = "usd"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
}

// ---- Clubs (organizations) ----

export type { ClubRole } from "./clubs";

/** What a club shows on its pages and events. */
export interface ClubBrand {
  slug: string;
  name: string;
  /** "#rrggbb" */
  color: string;
  tagline: string;
}

export interface MyClub extends ClubBrand {
  roles: ClubRole[];
}

export interface ClubMember {
  userId: Id;
  name: string;
  email: string;
  roles: ClubRole[];
}

export interface ClubInviteInfo {
  id: Id;
  email: string;
  roles: ClubRole[];
  expiresAt: number;
}

export interface PendingClubInvite {
  id: Id;
  roles: ClubRole[];
  club: ClubBrand;
}

export interface ClubDetail extends ClubBrand {
  /** The signed-in user's roles here (empty if not a member). */
  myRoles: ClubRole[];
  /** Which roles the viewer may give members (empty = none). */
  assignable: ClubRole[];
  tournaments: TournamentSummary[];
  /** Members only. Everyone for the people who run the club; just yourself for other members. */
  members: ClubMember[] | null;
  /** For those who can give roles: invites not yet accepted. */
  invites: ClubInviteInfo[] | null;
}

// ---- Tournament Director applications ----

export type ApplicationStatus = "pending" | "approved" | "declined";

/** Someone asking to run tournaments, for a new club or one that's already here. */
export interface DirectorApplication {
  id: Id;
  /** The existing club they want to direct, or null for a new one. */
  club: ClubBrand | null;
  /** The club's name (what they typed, for a new one). */
  clubName: string;
  about: string;
  status: ApplicationStatus;
  /** What the site owner wrote when answering. */
  note: string;
  createdAt: number;
  decidedAt: number | null;
}

/** An application as the site owner sees it. */
export interface AdminApplication extends DirectorApplication {
  user: { id: Id; name: string; email: string };
  /** They've confirmed their email address (or this site doesn't send email). Needed before a yes. */
  emailConfirmed: boolean;
  /** Tournament Directors the existing club already has. */
  directors: string[];
}

// ---- Club payouts (Stripe Connect) ----

/** none = not started; incomplete = Stripe still needs details; ready = can take card payments. */
export type PayoutState = "none" | "incomplete" | "ready";

/** Director dashboard: money, sign-ups and payouts for one tournament. Times are ms; the page buckets them by local day. */
export interface DirectorDashboard {
  currency: string;
  money: {
    /** Everything taken, before refunds. */
    grossCents: number;
    refundedCents: number;
    /** gross − refunded */
    netCents: number;
    onlineCents: number;
    deskCents: number;
    /** Ordinal's service fees from online payments, paid by players on top of the amounts here. */
    feesCents: number;
    /** Still owed by players holding spots. */
    outstandingCents: number;
  };
  registrations: {
    teams: number;
    confirmed: number;
    waitlisted: number;
    withdrawn: number;
    players: number;
    spots: number;
  };
  divisions: { id: Id; name: string; teams: number; maxTeams: number; confirmed: number; waitlisted: number; collectedCents: number; drawn: boolean }[];
  /** One per team sign-up (withdrawn ones included). */
  signups: number[];
  payments: { at: number; cents: number }[];
  refunds: { at: number; cents: number }[];
  payout: {
    /** null = not a club tournament, so players can't pay online. */
    club: { name: string; slug: string; state: PayoutState } | null;
    /** Online payments to the club's Stripe account, after refunds and before Stripe's card fees. */
    toClubCents: number;
  };
  paymentsMode: "stripe" | "test" | "off";
}

export interface ClubPayouts {
  /** Online payments (and so payouts) are set up on this site. */
  available: boolean;
  mode: "stripe" | "test" | "off";
  state: PayoutState;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  /** Ordinal's service fee per player per tournament or league season. */
  feeCents: number;
}

// ---- Check-in ----

/** A ready match held up by players who haven't checked in. */
export interface CheckInWaitInfo {
  matchId: Id;
  playerId: Id;
  /** When the server first saw this player holding the match up (ms). */
  since: number;
  /** Waited longer than the tournament's no-show time. */
  noShow: boolean;
}

/** A tournament the signed-in player plays in today. */
export interface SelfCheckIn {
  tournamentId: Id;
  /** Names of their brackets being played today. */
  brackets: string[];
  /** When they checked in today (ms), or null. */
  checkedInAt: number | null;
}

/** The desk's code for players to check themselves in. Staff only. */
export interface CheckInCode {
  /** Today at the venue, "YYYY-MM-DD". */
  day: string;
  /** Five digits, the same for everyone today. Null when nothing is played today. */
  code: string | null;
  /** The next day there will be a code, if known. */
  nextDay: string | null;
  /** People in a bracket that starts today but isn't drawn yet, so they aren't among the tournament's players. */
  undrawn: UndrawnCheckIn[];
}

export interface UndrawnCheckIn {
  userId: Id;
  name: string;
  brackets: string[];
  checkedInAt: number | null;
}

// ---- Player profiles (across every tournament) ----

/** One bracket a player was in, on their profile. */
export interface ProfileBracket {
  eventId: Id;
  name: string;
  kind: import("./achievements").BracketKind;
  partners: (PersonRef & { name: string })[];
  wins: number;
  losses: number;
  /** Medal, once the bracket is decided. */
  place: 1 | 2 | 3 | null;
}

/** One tournament on a player's profile: brackets played, or divisions registered for (not drawn yet). */
export interface ProfileTournament {
  id: Id;
  name: string;
  dates: string;
  startDate: string | null;
  club: ClubBrand | null;
  /** Their player page there, with every match; null until a bracket is drawn. */
  playerId: Id | null;
  brackets: ProfileBracket[];
  registeredFor: string[];
}

/** All anyone else sees of a private profile: the current ratings, but no rating changes, games, medals or tournaments. */
export interface HiddenProfile {
  id: string;
  /** First name and last initial. */
  name: string;
  hidden: true;
  /** Current ORS only; null = not rated yet. */
  ratings: { doubles: OrsTag; singles: OrsTag };
}

export interface PlayerProfile {
  id: string;
  name: string;
  isMe: boolean;
  /** Shown to everyone; when false others get a HiddenProfile. */
  isPublic: boolean;
  memberSince: number;
  ratings: PlayerRatings;
  medals: { gold: number; silver: number; bronze: number; total: number };
  stats: { tournaments: number; matches: number; wins: number; losses: number };
  tournaments: ProfileTournament[];
  achievements: import("./achievements").Achievement[];
  clubs: ClubBrand[];
  /** Where they play, if they added it. Not shown to guests, or for someone we know is under 18 (except to themselves). */
  place: { city: string; state: string } | null;
  /** Their approved photo (see photos.ts). */
  photoId: string | null;
  /** Only on your own profile. */
  myPhoto?: import("./photos").MyPhoto;
}

// ---- Event finder and club follows ----

export interface DiscoverDivision {
  name: string;
  kind: import("./achievements").BracketKind;
  /** Per player, in the tournament's currency. */
  feeCents: number;
  spotsLeft: number | null;
  status: "open" | "closed" | "drawn";
  /** Skill range players must fall in, from the division's eligibility rules. */
  minRating: number | null;
  maxRating: number | null;
  minAge: number | null;
  maxAge: number | null;
}

export interface DiscoverEvent {
  id: Id;
  name: string;
  venue: string;
  address: Address | null;
  timeZone: string;
  flyer: TournamentFlyer | null;
  dates: string;
  startDate: string | null;
  endDate: string | null;
  club: ClubBrand | null;
  registrationOpen: boolean;
  currency: string;
  entryFeeCents: number;
  players: number;
  divisions: DiscoverDivision[];
  isDemo: boolean;
}

export interface ClubCard extends ClubBrand {
  followers: number;
  following: boolean;
  /** Tournaments that haven't finished yet. */
  upcoming: number;
}
