// Profile photos. Nobody else sees a photo until a site owner approves it (server/photos.ts).

/** Photos are cropped to a square this size in the browser, which also drops location and camera details. */
export const PHOTO_SIZE = 512;
export const MAX_PHOTO_BYTES = 500 * 1024;

export const PHOTO_RULES = [
  "Use a photo of yourself, or one you have the right to use.",
  "No nudity, sexual images or sexual poses.",
  "No violence, hate, threats, drugs or weapons.",
  "No ads, contact details or pretending to be someone else.",
] as const;

/** Why a photo was turned down or reported. */
export const PHOTO_REASONS = {
  sexual: "Nudity or sexual content",
  hate: "Hate, violence or threats",
  not_theirs: "Not their photo",
  spam: "Ads or contact details",
  other: "Breaks another photo rule",
} as const;
export type PhotoReason = keyof typeof PHOTO_REASONS;

export const photoUrl = (id: string) => `/api/photos/${encodeURIComponent(id)}`;

/** Your own photo's standing, only ever sent to you. */
export interface MyPhoto {
  /** Uploaded and waiting for approval. */
  pendingId: string | null;
  /** Why the last one was turned down or taken down. */
  rejected: PhotoReason | null;
}

/** One photo for the site owner to look at. */
export interface PhotoToReview {
  id: string;
  user: { id: string; name: string };
  /** new = not shown to anyone yet; reported = showing now. */
  kind: "new" | "reported";
  reports: { reason: PhotoReason; count: number }[];
  at: number;
}
