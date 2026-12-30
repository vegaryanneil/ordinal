// A tournament's or league's flyer and its sponsors. The files live on the server
// (see server/media.ts and server/leagueMedia.ts); the event itself only keeps
// what's needed to show them.

export interface Flyer {
  /** Served at /api/files/:id. */
  id: string;
  mime: FlyerMime;
  /** The uploaded file's name, for the download link. */
  name: string;
  size: number;
}
export type TournamentFlyer = Flyer;

export interface Sponsor {
  id: string;
  name: string;
  /** Their website, http(s) only; "" for none. */
  url: string;
  /** A short thank-you line, e.g. "Ball sponsor"; "" for none. */
  message: string;
  /** Logo upload id; null to show the name as text. */
  logo: string | null;
}

export const IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp"] as const;
export const FLYER_MIMES = [...IMAGE_MIMES, "application/pdf"] as const;
export type FlyerMime = (typeof FLYER_MIMES)[number];
export type ImageMime = (typeof IMAGE_MIMES)[number];

export const MAX_FLYER_BYTES = 5 * 1024 * 1024;
export const MAX_LOGO_BYTES = 1024 * 1024;
export const MAX_SPONSORS = 30;
export const SPONSOR_LIMITS = { name: 60, url: 200, message: 120 } as const;

export const fileUrl = (id: string) => `/api/files/${encodeURIComponent(id)}`;
/** A league's file. Leagues are private, so someone who hasn't joined yet needs their invite code to see it. */
export const leagueFileUrl = (id: string, invite?: string) => `/api/league-files/${encodeURIComponent(id)}${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`;
export const isImage = (mime: string) => (IMAGE_MIMES as readonly string[]).includes(mime);

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${Number((n / 1024 / 1024).toFixed(1))} MB`;
}

/** The file type from its first bytes, so a renamed file can't pass as an image. */
export function sniffMime(b: Uint8Array): FlyerMime | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, k) => b[i + k] === x);
  if (b.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (b.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (b.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (b.length >= 5 && at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  return null;
}
