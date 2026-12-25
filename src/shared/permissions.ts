// Who may do what. The server enforces this table; the app uses the same table
// only to hide buttons people can't use. Change a role's powers here.

/**
 * Site-wide role.
 * - owner: runs the whole site; approves Tournament Directors; full control of every tournament.
 * - director: from before clubs ran everything: may create tournaments with no club. Kept for
 *   the accounts that have it, but no longer given out. New directors apply and are approved into a club.
 * - null: everyone else, and every new account (plays, registers, follows).
 */
export type SiteRole = "owner" | "director" | null;

/**
 * Role inside one tournament. "owner" is the site owner viewing any tournament.
 * People can hold several at once (say, Check-in desk and Scorekeeper); their powers add up.
 */
export type TournamentRole = "owner" | StaffRole | "player" | null;

/** Everyone who helps run a tournament. */
export type StaffRole = "director" | "co_director" | "checkin_desk" | "scorekeeper";

/** Staff roles, strongest first: the first one someone holds is the one shown next to their name. */
export const STAFF_ROLES: StaffRole[] = ["director", "co_director", "checkin_desk", "scorekeeper"];

export const ROLE_LABELS: Record<Exclude<TournamentRole, null>, string> = {
  owner: "Owner",
  director: "Tournament Director",
  co_director: "Co-Tournament Director",
  checkin_desk: "Check-in Desk",
  scorekeeper: "Scorekeeper",
  player: "Player",
};

/** "Check-in Desk and Scorekeeper": every staff role someone holds, strongest first. A plain player gets "Player". */
export function roleNames(roles: readonly TournamentRole[]): string {
  const staff = (["owner", ...STAFF_ROLES] as const).filter((r) => roles.includes(r)).map((r) => ROLE_LABELS[r]);
  return staff.length ? staff.join(" and ") : roles.includes("player") ? ROLE_LABELS.player : "";
}

export const SITE_ROLE_LABELS: Record<Exclude<SiteRole, null> | "none", string> = {
  owner: "Owner",
  director: "Tournament Director",
  none: "Player / spectator",
};

const STAFF: TournamentRole[] = ["owner", "director", "co_director"];
const LEADS: TournamentRole[] = ["owner", "director"];

export const PERMISSIONS = {
  // Running the day
  "scores.own": [...STAFF, "scorekeeper", "player"], // enter / confirm / dispute your own matches
  "scores.any": [...STAFF, "scorekeeper"], // enter, correct or clear any score
  courts: [...STAFF, "scorekeeper"], // call matches to courts, close courts, auto-dispatch now
  "brackets.create": STAFF, // add brackets, set start times, pause
  "brackets.delete": LEADS,
  "play.settings": STAFF, // auto-dispatch, rest, auto-confirm times, require check-in
  checkin: [...STAFF, "checkin_desk"], // see the daily code and check players in at the desk
  "checkin.reset": STAFF, // clear everyone's check-ins at once
  "players.codes": STAFF, // see player claim codes
  // Registration and money
  "registration.desk": STAFF, // view entries, mark paid at the desk, promote, extend holds, seeds, draw brackets
  "registration.setup": LEADS, // open/close, fees, refund deadline, divisions
  "registration.refund": LEADS, // withdraw a team and refund it
  // The tournament itself
  "tournament.edit": LEADS, // name, venue, dates, courts
  "tournament.delete": LEADS,
  "staff.view": STAFF,
  "staff.coDirectors": LEADS, // add / remove Co-Tournament Directors
  "staff.directors": ["owner"], // add / remove Tournament Directors
} satisfies Record<string, TournamentRole[]>;

export type Permission = keyof typeof PERMISSIONS;

/** Whether any of these roles allows this. */
export function can(roles: readonly TournamentRole[], perm: Permission): boolean {
  return roles.some((r) => r !== null && (PERMISSIONS[perm] as TournamentRole[]).includes(r));
}

/** Owner, director or co-director: the people who run the whole day. Desk helpers and scorekeepers aren't. */
export const runsTheDay = (roles: readonly TournamentRole[]) => roles.some((r) => STAFF.includes(r));

/** The role to show for someone holding several. */
export const topRole = (roles: readonly TournamentRole[]): TournamentRole =>
  (["owner", ...STAFF_ROLES, "player"] as TournamentRole[]).find((r) => roles.includes(r)) ?? null;

/** Site-wide abilities. */
export const canCreateTournaments = (r: SiteRole) => r === "owner" || r === "director";
export const canManageUsers = (r: SiteRole) => r === "owner";
