// Clubs (organizations): roles, labels and the brand colours offered when
// starting one. Shared by the server (validation) and the app (forms, badges).

export const CLUB_ROLES = ["admin", "director", "staff"] as const;
export type ClubRole = (typeof CLUB_ROLES)[number];

export const CLUB_ROLE_LABELS: Record<ClubRole, string> = {
  admin: "Admin",
  director: "Director",
  staff: "Staff",
};

export const CLUB_ROLE_HELP: Record<ClubRole, string> = {
  admin: "Runs the club: settings, colors, members and invites. Tournament Director of every club tournament.",
  director: "Creates and runs the club's tournaments as Tournament Director.",
  staff: "Helps run every club tournament as Co-Tournament Director: scores, courts and the front desk.",
};

export const CLUB_COLORS = ["#2f47c9", "#0f766e", "#15803d", "#b45309", "#c2410c", "#be123c", "#7e22ce", "#334155"];

/** Black or white, whichever reads better on this background colour. */
export function textOn(hex: string): "#ffffff" | "#111827" {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.4 ? "#111827" : "#ffffff";
}

/** "Lakeside Pickleball Club" -> "LP". */
export function clubInitials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w) && !/^(the|of|and|club)$/i.test(w));
  return (words.length ? words : name.split(/\s+/)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}
