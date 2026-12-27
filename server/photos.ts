import { randomBytes } from "node:crypto";
import { MAX_PHOTO_BYTES, PHOTO_REASONS, type MyPhoto, type PhotoReason, type PhotoToReview } from "../src/shared/photos";
import { tx, type DB } from "./db";
import { HttpError } from "./tournaments";

// Profile photos, checked by a person before anyone else sees them.
//
// A new photo is "pending": only the person who uploaded it and the site owners
// can open it. An owner approves it (it replaces the last one) or turns it down
// (the image is erased, the reason is kept for the player). Anyone signed in can
// report a photo that's showing, which puts it back in front of the owners.

const newId = () => randomBytes(16).toString("base64url");
const MAX_SIDE = 1024;

/**
 * Checks that a file really is one square JPEG, and returns it without its extras:
 * location, camera details, comments and anything tacked on the end.
 * The app always sends a fresh square JPEG; this is for anything that doesn't come from the app.
 */
export function cleanJpeg(b: Buffer): Buffer {
  const bad = () => new HttpError(415, "That photo couldn't be read. Try a different one.");
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw bad();
  const keep: Buffer[] = [b.subarray(0, 2)];
  let size: [number, number] | null = null;
  let scans = 0;
  let i = 2;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) throw bad();
    const m = b[i + 1];
    if (m === 0xff) {
      i++; // padding
      continue;
    }
    if (m === 0xd9) {
      if (!size || !scans) throw bad();
      if (size[0] !== size[1] || size[0] > MAX_SIDE || size[0] < 1) throw new HttpError(400, `Photos need to be square, up to ${MAX_SIDE} pixels.`);
      keep.push(b.subarray(i, i + 2));
      return Buffer.concat(keep);
    }
    if (i + 4 > b.length) throw bad();
    const len = b.readUInt16BE(i + 2);
    let end = i + 2 + len;
    if (len < 2 || end > b.length) throw bad();
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (len < 8 || size) throw bad();
      size = [b.readUInt16BE(i + 5), b.readUInt16BE(i + 7)];
    }
    if (m === 0xda) {
      // The picture itself: runs until a marker that isn't an escaped byte or a restart.
      scans++;
      while (end + 1 < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++;
    }
    const extra = (m >= 0xe1 && m <= 0xef && m !== 0xee) || m === 0xfe;
    if (!extra) keep.push(b.subarray(i, end));
    i = end;
  }
  throw bad();
}

export function uploadPhoto(db: DB, userId: string, bytes: unknown, now = Date.now()) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw new HttpError(400, "Choose a photo to upload.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new HttpError(413, "That photo is too big.");
  const clean = cleanJpeg(bytes);
  tx(db, () => {
    // One waiting at a time; the approved one keeps showing until this is approved.
    db.prepare("DELETE FROM profile_photos WHERE user_id = ? AND status <> 'approved'").run(userId);
    db.prepare("INSERT INTO profile_photos (id, user_id, bytes, status, created_at) VALUES (?, ?, ?, 'pending', ?)").run(newId(), userId, clean, now);
  });
}

export const removePhotos = (db: DB, userId: string) => void db.prepare("DELETE FROM profile_photos WHERE user_id = ?").run(userId);

/** Clears the "wasn't approved" message, leaving any photo that's showing. */
export const dismissRejected = (db: DB, userId: string) => void db.prepare("DELETE FROM profile_photos WHERE user_id = ? AND status = 'rejected'").run(userId);

/** The photo everyone sees; null if there isn't an approved one. */
export const approvedPhoto = (db: DB, userId: string): string | null =>
  (db.prepare("SELECT id FROM profile_photos WHERE user_id = ? AND status = 'approved'").get(userId) as { id: string } | undefined)?.id ?? null;

export function myPhoto(db: DB, userId: string): MyPhoto {
  const r = db.prepare("SELECT id, status, reason FROM profile_photos WHERE user_id = ? AND status <> 'approved'").get(userId) as { id: string; status: string; reason: PhotoReason | null } | undefined;
  return { pendingId: r?.status === "pending" ? r.id : null, rejected: r?.status === "rejected" ? (r.reason ?? "other") : null };
}

/** The image, if this viewer may see it. Private profiles' photos are only for them and the site owners. */
export function photoFor(db: DB, id: string, viewer: { id?: string; owner: boolean }): Buffer {
  const r = db
    .prepare("SELECT p.user_id, p.bytes, p.status, u.profile_public FROM profile_photos p JOIN users u ON u.id = p.user_id WHERE p.id = ? AND p.status <> 'rejected'")
    .get(id) as { user_id: string; bytes: Uint8Array; status: string; profile_public: number } | undefined;
  if (!r || !(viewer.owner || viewer.id === r.user_id || (r.status === "approved" && r.profile_public))) throw new HttpError(404, "Photo not found.");
  return Buffer.from(r.bytes);
}

const isReason = (v: unknown): v is PhotoReason => typeof v === "string" && Object.hasOwn(PHOTO_REASONS, v);

export function reportPhoto(db: DB, id: string, userId: string, reason: unknown, now = Date.now()) {
  if (!isReason(reason)) throw new HttpError(400, "Choose what's wrong with the photo.");
  photoFor(db, id, { id: userId, owner: false }); // only what they can see
  const p = db.prepare("SELECT user_id, status FROM profile_photos WHERE id = ?").get(id) as { user_id: string; status: string };
  if (p.user_id === userId) throw new HttpError(400, "That's your own photo. You can remove it from your profile.");
  db.prepare("INSERT OR REPLACE INTO photo_reports (photo_id, user_id, reason, created_at) VALUES (?, ?, ?, ?)").run(id, userId, reason, now);
}

const WAITING = "(p.status = 'pending' OR (p.status = 'approved' AND EXISTS (SELECT 1 FROM photo_reports r WHERE r.photo_id = p.id)))";
export const photosWaiting = (db: DB): number => (db.prepare(`SELECT COUNT(*) AS n FROM profile_photos p WHERE ${WAITING}`).get() as { n: number }).n;

/** Reported ones first (people can see those now), then the longest waiting. */
export function photosToReview(db: DB): PhotoToReview[] {
  const rows = db
    .prepare(`SELECT p.id, p.user_id, u.name, p.status, p.created_at FROM profile_photos p JOIN users u ON u.id = p.user_id WHERE ${WAITING} ORDER BY p.status = 'approved' DESC, p.created_at LIMIT 100`)
    .all() as { id: string; user_id: string; name: string; status: string; created_at: number }[];
  const reports = db.prepare("SELECT reason, COUNT(*) AS count FROM photo_reports WHERE photo_id = ? GROUP BY reason ORDER BY count DESC");
  return rows.map((r) => ({
    id: r.id,
    user: { id: r.user_id, name: r.name },
    kind: r.status === "pending" ? "new" : "reported",
    reports: (reports.all(r.id) as { reason: PhotoReason; count: number }[]).map((x) => ({ ...x })),
    at: r.created_at,
  }));
}

/** An owner's answer. It's for this exact photo: if the player has since changed it, the owner has to look at the new one. */
export function decidePhoto(db: DB, id: string, ownerId: string, input: { approve?: unknown; reason?: unknown } | undefined, now = Date.now()) {
  if (typeof input?.approve !== "boolean") throw new HttpError(400, "Approve the photo or turn it down.");
  const p = db.prepare("SELECT user_id FROM profile_photos WHERE id = ? AND status <> 'rejected'").get(id) as { user_id: string } | undefined;
  if (!p) throw new HttpError(404, "That photo has been changed or removed. Here's the latest list.");
  const reason = input.reason;
  if (!input.approve && !isReason(reason)) throw new HttpError(400, "Choose why, so the player knows.");
  tx(db, () => {
    db.prepare("DELETE FROM photo_reports WHERE photo_id = ?").run(id);
    if (input.approve) {
      db.prepare("DELETE FROM profile_photos WHERE user_id = ? AND id <> ? AND status = 'approved'").run(p.user_id, id);
      db.prepare("UPDATE profile_photos SET status = 'approved', reason = NULL, decided_by = ?, decided_at = ? WHERE id = ?").run(ownerId, now, id);
    } else {
      // Taking down a reported photo while a new one waits: the new one stays in line.
      const waiting = db.prepare("SELECT 1 FROM profile_photos WHERE user_id = ? AND id <> ? AND status = 'pending'").get(p.user_id, id);
      if (waiting) db.prepare("DELETE FROM profile_photos WHERE id = ?").run(id);
      else db.prepare("UPDATE profile_photos SET status = 'rejected', bytes = x'', reason = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(reason as string, ownerId, now, id);
    }
  });
  return p.user_id;
}
