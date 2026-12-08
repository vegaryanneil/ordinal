// Who may do what. The server enforces this table; the app uses the same table
// only to hide buttons people can't use. Change a role's powers here.

/**
 * Site-wide role.
 * - owner: runs the whole site; assigns roles; full control of every tournament.
 * - director: may create tournaments (and is Tournament Director of the ones they create).
 * - null: everyone else (can still play, register, follow).
 */
export type SiteRole = "owner" | "director" | null;

/** Role inside one tournament. "owner" is the site owner viewing any tournament. */
export type TournamentRole = "owner" | "director" | "co_director" | "player" | null;

/** Staff roles stored per tournament. */
export type StaffRole = "director" | "co_director";

export const ROLE_LABELS: Record<Exclude<TournamentRole, null>, string> = {
  owner: "Owner",
  director: "Tournament Director",
  co_director: "Co-Tournament Director",
  player: "Player",
};

export const SITE_ROLE_LABELS: Record<Exclude<SiteRole, null> | "none", string> = {
  owner: "Owner",
  director: "Tournament Director",
  none: "Player / follower",
};

const STAFF: TournamentRole[] = ["owner", "director", "co_director"];
const LEADS: TournamentRole[] = ["owner", "director"];

export const PERMISSIONS = {
  // Running the day
  "scores.own": [...STAFF, "player"], // enter / confirm / dispute your own matches
  "scores.any": STAFF, // enter, correct or clear any score
  courts: STAFF, // call matches to courts, close courts, auto-dispatch now
  "brackets.create": STAFF, // add brackets, set start times, pause
  "brackets.delete": LEADS,
  "play.settings": STAFF, // auto-dispatch, rest, auto-confirm times, require check-in
  checkin: STAFF, // check players in at the desk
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

export function can(role: TournamentRole, perm: Permission): boolean {
  return role !== null && (PERMISSIONS[perm] as TournamentRole[]).includes(role);
}

export const isStaff = (role: TournamentRole) => role === "owner" || role === "director" || role === "co_director";

/** Site-wide abilities. */
export const canCreateTournaments = (r: SiteRole) => r === "owner" || r === "director";
export const canManageUsers = (r: SiteRole) => r === "owner";
