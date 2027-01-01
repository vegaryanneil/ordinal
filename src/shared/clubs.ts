// Clubs (organizations): roles, labels and the brand colours offered when
// starting one. Shared by the server (validation) and the app (forms, badges).

/** What a member can be in a club, in the order they're listed. A member can hold any mix of them. */
export const CLUB_ROLES = ["director", "admin", "co_director", "checkin_desk", "scorekeeper", "player"] as const;
export type ClubRole = (typeof CLUB_ROLES)[number];

/** The roles a club's Tournament Directors can give. "director" only comes from the site owner's approval. */
export const ASSIGNABLE_CLUB_ROLES: ClubRole[] = CLUB_ROLES.filter((r) => r !== "director");

export const CLUB_ROLE_LABELS: Record<ClubRole, string> = {
  director: "Tournament Director",
  admin: "Club Admin",
  co_director: "Co-Tournament Director",
  checkin_desk: "Check-in Desk",
  scorekeeper: "Scorekeeper",
  player: "Player",
};

export const CLUB_ROLE_HELP: Record<ClubRole, string> = {
  director: "Creates and runs the club's tournaments and leagues, and gives members their roles. Approved by Ordinal.",
  admin: "Looks after the club's name, colors and payouts. No tournament tools.",
  co_director: "Runs game day at every club tournament, including brackets, sign-ups and desk payments.",
  checkin_desk: "Sees the daily code and checks players in. No phone numbers or payments.",
  scorekeeper: "Enters and corrects scores, and sends matches to courts. Good for referees too.",
  player: "A club member with no staff tools.",
};

/** "Check-in Desk and Scorekeeper", in the usual order. */
export function clubRoleNames(roles: readonly ClubRole[]): string {
  const names = CLUB_ROLES.filter((r) => roles.includes(r)).map((r) => CLUB_ROLE_LABELS[r]);
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export const CLUB_COLORS = ["#122d28", "#2f47c9", "#0f766e", "#15803d", "#b45309", "#c2410c", "#be123c", "#7e22ce", "#334155"];

/** Black or white, whichever reads better on this background colour. */
export function textOn(hex: string): "#ffffff" | "#122d28" {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.4 ? "#122d28" : "#ffffff";
}

/** "Lakeside Pickleball Club" -> "LP". */
export function clubInitials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w) && !/^(the|of|and|club)$/i.test(w));
  return (words.length ? words : name.split(/\s+/)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}
