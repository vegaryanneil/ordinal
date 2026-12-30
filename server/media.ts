import { randomBytes } from "node:crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { PublicUser } from "../src/shared/api";
import {
  FLYER_MIMES,
  isImage,
  MAX_FLYER_BYTES,
  MAX_LOGO_BYTES,
  MAX_SPONSORS,
  sniffMime,
  SPONSOR_LIMITS,
  type FlyerMime,
  type Sponsor,
} from "../src/shared/media";
import type { Hub } from "./app";
import { AttemptLimiter } from "./auth";
import { tx, type DB } from "./db";
import { audit, HttpError, mutateTournament, requirePerm, type Applied } from "./tournaments";

// A tournament's flyer (one image or PDF) and its sponsors (a name, and
// optionally a logo, website and thank-you line). Directors manage them; anyone
// can see them. Files are checked by their first bytes, not their name or the
// type the browser claims, and only JPEG, PNG, WebP and PDF are accepted (no
// SVG, which can carry scripts).

export const newId = () => randomBytes(12).toString("base64url");
/** Logos uploaded but not yet saved to a sponsor are kept this long, then cleared. */
export const UNSAVED_LOGO_MS = 60 * 60_000;
/** Logos a tournament or league may hold at once, saved or still being added. */
export const MAX_LOGOS = MAX_SPONSORS + 10;

const EXT: Record<FlyerMime, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

/** A tidy download name: letters, digits, spaces, dots and dashes, ending in the right extension. */
export function cleanFileName(raw: unknown, mime: FlyerMime): string {
  const base = (typeof raw === "string" ? raw : "")
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .replace(/[^\w .-]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return `${base || "flyer"}.${EXT[mime]}`;
}

export function checkFile(bytes: Buffer, allowed: readonly string[], max: number, what: string): FlyerMime {
  if (!bytes.length) throw new HttpError(400, "Choose a file to upload.");
  if (bytes.length > max) throw new HttpError(413, `That ${what} is too big. Keep it under ${Math.round(max / 1024 / 1024)} MB.`);
  const mime = sniffMime(bytes);
  if (!mime || !allowed.includes(mime))
    throw new HttpError(415, allowed.includes("application/pdf") ? "Use a JPEG, PNG or WebP image, or a PDF." : "Use a JPEG, PNG or WebP image.");
  return mime;
}

function store(db: DB, tid: string, kind: "flyer" | "logo", mime: string, bytes: Buffer, userId: string, now: number): string {
  const id = newId();
  db.prepare("INSERT INTO uploads (id, tournament_id, kind, mime, bytes, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    id,
    tid,
    kind,
    mime,
    bytes,
    bytes.length,
    userId,
    now,
  );
  return id;
}

export function setFlyer(db: DB, tid: string, userId: string, bytes: Buffer, name: unknown, now = Date.now()): Applied {
  const mime = checkFile(bytes, FLYER_MIMES, MAX_FLYER_BYTES, "flyer");
  let old: string | undefined;
  const out = tx(db, () => {
    const id = store(db, tid, "flyer", mime, bytes, userId, now);
    const applied = mutateTournament(db, tid, (s) => {
      old = s.flyer?.id;
      return { ...s, flyer: { id, mime, name: cleanFileName(name, mime), size: bytes.length } };
    });
    if (old) db.prepare("DELETE FROM uploads WHERE id = ? AND tournament_id = ?").run(old, tid);
    return applied;
  });
  return out;
}

export function removeFlyer(db: DB, tid: string): Applied {
  let old: string | undefined;
  const out = mutateTournament(db, tid, ({ flyer, ...s }) => {
    old = flyer?.id;
    return s;
  });
  if (old) db.prepare("DELETE FROM uploads WHERE id = ? AND tournament_id = ?").run(old, tid);
  return out;
}

export function addLogo(db: DB, tid: string, userId: string, bytes: Buffer, now = Date.now()): string {
  const mime = checkFile(bytes, ["image/jpeg", "image/png", "image/webp"], MAX_LOGO_BYTES, "logo");
  clearUnsavedLogos(db, tid, now);
  const n = (db.prepare("SELECT COUNT(*) AS n FROM uploads WHERE tournament_id = ? AND kind = 'logo'").get(tid) as { n: number }).n;
  if (n >= MAX_LOGOS) throw new HttpError(429, "Too many logos waiting to be saved. Save or remove some sponsors first.");
  return store(db, tid, "logo", mime, bytes, userId, now);
}

/** Logos no sponsor uses: dropped once they're an hour old (an upload whose sponsor was never saved). */
function clearUnsavedLogos(db: DB, tid: string, now: number, keep?: Set<string>) {
  const used = keep ?? new Set((loadSponsors(db, tid) ?? []).map((s) => s.logo).filter((x): x is string => !!x));
  const rows = db.prepare("SELECT id, created_at FROM uploads WHERE tournament_id = ? AND kind = 'logo'").all(tid) as { id: string; created_at: number }[];
  const del = db.prepare("DELETE FROM uploads WHERE id = ?");
  for (const r of rows) if (!used.has(r.id) && now - r.created_at > UNSAVED_LOGO_MS) del.run(r.id);
}

function loadSponsors(db: DB, tid: string): Sponsor[] | undefined {
  const row = db.prepare("SELECT state_json FROM tournaments WHERE id = ?").get(tid) as { state_json: string } | undefined;
  return row ? (JSON.parse(row.state_json).sponsors as Sponsor[] | undefined) : undefined;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

/** Checks a whole sponsor list from the editor. `logoOk` says whether an uploaded logo belongs to this tournament or league. */
export function checkSponsors(raw: unknown, logoOk: (id: string) => boolean): Sponsor[] {
  if (!Array.isArray(raw)) throw new HttpError(400, "Send the list of sponsors.");
  if (raw.length > MAX_SPONSORS) throw new HttpError(400, `Up to ${MAX_SPONSORS} sponsors.`);
  const ids = new Set<string>();
  return raw.map((r: Record<string, unknown>) => {
    const name = text(r?.name);
    if (!name) throw new HttpError(400, "Give each sponsor a name (it's also read out in place of a logo).");
    if (name.length > SPONSOR_LIMITS.name) throw new HttpError(400, `Keep sponsor names under ${SPONSOR_LIMITS.name} characters.`);
    const message = text(r.message);
    if (message.length > SPONSOR_LIMITS.message) throw new HttpError(400, `Keep the thank-you line under ${SPONSOR_LIMITS.message} characters.`);
    let url = text(r.url);
    if (url) {
      if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new HttpError(400, `"${text(r.url)}" isn't a web address.`);
      }
      if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname.includes(".")) throw new HttpError(400, `"${text(r.url)}" isn't a web address.`);
      url = parsed.href;
      if (url.length > SPONSOR_LIMITS.url) throw new HttpError(400, "That web address is too long.");
    }
    const logo = typeof r.logo === "string" && r.logo ? r.logo : null;
    if (logo && !logoOk(logo)) throw new HttpError(400, "That logo has expired. Upload it again.");
    let id = typeof r.id === "string" && /^[\w-]{1,40}$/.test(r.id) ? r.id : newId();
    if (ids.has(id)) id = newId();
    ids.add(id);
    return { id, name, url, message, logo };
  });
}

export function setSponsors(db: DB, tid: string, raw: unknown, now = Date.now()): Applied {
  const mine = db.prepare("SELECT 1 FROM uploads WHERE id = ? AND tournament_id = ? AND kind = 'logo'");
  const sponsors = checkSponsors(raw, (id) => !!mine.get(id, tid));
  const before = new Set((loadSponsors(db, tid) ?? []).map((s) => s.logo).filter(Boolean));
  const out = mutateTournament(db, tid, (s) => {
    const { sponsors: _old, ...rest } = s;
    return sponsors.length ? { ...rest, sponsors } : rest;
  });
  const used = new Set(sponsors.map((s) => s.logo).filter((x): x is string => !!x));
  // Logos taken off a sponsor go now; unsaved ones go once they're an hour old.
  const del = db.prepare("DELETE FROM uploads WHERE id = ? AND tournament_id = ?");
  for (const id of before) if (id && !used.has(id)) del.run(id, tid);
  clearUnsavedLogos(db, tid, now, used);
  return out;
}

export function getFile(db: DB, id: string): { mime: string; bytes: Uint8Array; kind: string } | null {
  return (db.prepare("SELECT mime, bytes, kind FROM uploads WHERE id = ?").get(id) as { mime: string; bytes: Uint8Array; kind: string } | undefined) ?? null;
}

// ---- Routes -------------------------------------------------------------------------

type Req = Request & { user?: PublicUser | null };

/** Raw request body up to `limit` bytes; anything bigger gets a friendly 413. */
export const rawBody = (limit: number, what: string) => {
  const parse = express.raw({ type: () => true, limit });
  return (req: Request, res: Response, next: NextFunction) =>
    parse(req, res, (err?: unknown) => {
      if (!err) return next();
      const tooBig = (err as { type?: string }).type === "entity.too.large";
      res.status(tooBig ? 413 : 400).json({ ok: false, error: tooBig ? `That ${what} is too big. Keep it under ${Math.round(limit / 1024 / 1024)} MB.` : "Couldn't read that upload." });
    });
};

export function mountMedia(app: Express, db: DB, hub: Hub, opts: { uploadsPerUser?: number } = {}) {
  const uploads = new AttemptLimiter(opts.uploadsPerUser ?? 60, 60 * 60_000);
  const T = "/api/tournaments/:tid";
  const tidOf = (req: Request) => String(req.params.tid);

  const run =
    (fn: (req: Req, u: PublicUser) => object, opt: { upload?: boolean } = {}) =>
    (req: Req, res: Response) => {
      try {
        if (!req.user) throw new HttpError(401, "Sign in first.");
        requirePerm(db, tidOf(req), req.user.id, "tournament.edit");
        if (opt.upload && !uploads.allow(req.user.id)) throw new HttpError(429, "Too many uploads. Try again in a while.");
        res.json({ ok: true, ...fn(req, req.user) });
      } catch (e) {
        if (!(e instanceof HttpError)) console.error(e);
        res.status(e instanceof HttpError ? e.status : 500).json({ ok: false, error: e instanceof HttpError ? e.message : "Something went wrong." });
      }
    };
  const publish = (tid: string, out: Applied) => hub.broadcast({ type: "state", tournamentId: tid, version: out.version, state: out.state }, out.before);

  app.put(
    `${T}/flyer`,
    rawBody(MAX_FLYER_BYTES, "flyer"),
    run(
      (req, u) => {
        const tid = tidOf(req);
        const out = setFlyer(db, tid, u.id, req.body as Buffer, req.query.name);
        audit(db, tid, u.id, { type: "setFlyer", name: out.state.flyer?.name }, null);
        publish(tid, out);
        return { flyer: out.state.flyer };
      },
      { upload: true },
    ),
  );

  app.delete(
    `${T}/flyer`,
    run((req, u) => {
      const tid = tidOf(req);
      const out = removeFlyer(db, tid);
      audit(db, tid, u.id, { type: "removeFlyer" }, null);
      publish(tid, out);
      return {};
    }),
  );

  app.post(
    `${T}/logos`,
    rawBody(MAX_LOGO_BYTES, "logo"),
    run((req, u) => ({ id: addLogo(db, tidOf(req), u.id, req.body as Buffer) }), { upload: true }),
  );

  app.put(
    `${T}/sponsors`,
    run((req, u) => {
      const tid = tidOf(req);
      const out = setSponsors(db, tid, (req.body as { sponsors?: unknown } | undefined)?.sponsors);
      audit(db, tid, u.id, { type: "setSponsors", count: out.state.sponsors?.length ?? 0 }, null);
      publish(tid, out);
      return { sponsors: out.state.sponsors ?? [] };
    }),
  );

  // Files are public (tournaments are), and never change once uploaded, so they cache forever.
  app.get("/api/files/:id", (req, res) => {
    const f = getFile(db, String(req.params.id));
    if (!f) return res.status(404).json({ ok: false, error: "File not found." });
    sendFile(res, f, "public, max-age=31536000, immutable");
  });
}

/** Sends an uploaded file so that it can't run scripts. */
export function sendFile(res: Response, f: { mime: string; bytes: Uint8Array }, cache: string) {
  res.setHeader("Content-Type", f.mime);
  res.setHeader("Content-Length", String(f.bytes.byteLength));
  res.setHeader("Cache-Control", cache);
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  // Opened on its own, a file runs no scripts. An image can be sandboxed too; a PDF
  // can't (browsers won't show it), and needs object-src so the built-in viewer loads.
  if (isImage(f.mime)) res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  else {
    res.setHeader("Content-Security-Policy", "default-src 'none'; object-src 'self'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    res.setHeader("Content-Disposition", "inline");
  }
  res.end(Buffer.from(f.bytes));
}
