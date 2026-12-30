import type { Express, Request, Response } from "express";
import type { PublicUser } from "../src/shared/api";
import { FLYER_MIMES, IMAGE_MIMES, MAX_FLYER_BYTES, MAX_LOGO_BYTES, type Flyer, type Sponsor } from "../src/shared/media";
import { AttemptLimiter } from "./auth";
import { tx, type DB } from "./db";
import { canManage, isMember, league, mustManage, sponsorsOf, type LeagueRow } from "./leagues";
import { checkFile, checkSponsors, cleanFileName, MAX_LOGOS, newId, rawBody, sendFile, UNSAVED_LOGO_MS } from "./media";
import { HttpError } from "./tournaments";

// A league's flyer and sponsors: the same rules and limits as a tournament's
// (server/media.ts). Organizers manage them. Leagues are private, so their files
// are too: only the league's players and organizers, and anyone holding its
// current invite link, can open them. Files go when the league does.

function store(db: DB, id: string, kind: "flyer" | "logo", mime: string, bytes: Buffer, now: number): string {
  const file = newId();
  db.prepare("INSERT INTO league_uploads (id, league_id, kind, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(file, id, kind, mime, bytes, now);
  return file;
}

export function setLeagueFlyer(db: DB, id: string, user: PublicUser, bytes: Buffer, name: unknown, now = Date.now()): Flyer {
  mustManage(db, league(db, id), user);
  const mime = checkFile(bytes, FLYER_MIMES, MAX_FLYER_BYTES, "flyer");
  return tx(db, () => {
    db.prepare("DELETE FROM league_uploads WHERE league_id = ? AND kind = 'flyer'").run(id);
    const flyer: Flyer = { id: store(db, id, "flyer", mime, bytes, now), mime, name: cleanFileName(name, mime), size: bytes.length };
    db.prepare("UPDATE leagues SET flyer_json = ? WHERE id = ?").run(JSON.stringify(flyer), id);
    return flyer;
  });
}

export function removeLeagueFlyer(db: DB, id: string, user: PublicUser) {
  mustManage(db, league(db, id), user);
  tx(db, () => {
    db.prepare("UPDATE leagues SET flyer_json = '' WHERE id = ?").run(id);
    db.prepare("DELETE FROM league_uploads WHERE league_id = ? AND kind = 'flyer'").run(id);
  });
}

const logosIn = (sponsors: Sponsor[]) => new Set(sponsors.map((s) => s.logo).filter((x): x is string => !!x));

/** Drops logos no sponsor uses: ones just taken off a sponsor now, unsaved ones once they're an hour old. */
function clearLogos(db: DB, id: string, used: Set<string>, takenOff: Set<string>, now: number) {
  const rows = db.prepare("SELECT id, created_at FROM league_uploads WHERE league_id = ? AND kind = 'logo'").all(id) as { id: string; created_at: number }[];
  const del = db.prepare("DELETE FROM league_uploads WHERE id = ?");
  for (const r of rows) if (!used.has(r.id) && (takenOff.has(r.id) || now - r.created_at > UNSAVED_LOGO_MS)) del.run(r.id);
}

export function addLeagueLogo(db: DB, id: string, user: PublicUser, bytes: Buffer, now = Date.now()): string {
  const l = league(db, id);
  mustManage(db, l, user);
  const mime = checkFile(bytes, IMAGE_MIMES, MAX_LOGO_BYTES, "logo");
  clearLogos(db, id, logosIn(sponsorsOf(l)), new Set(), now);
  const n = (db.prepare("SELECT COUNT(*) AS n FROM league_uploads WHERE league_id = ? AND kind = 'logo'").get(id) as { n: number }).n;
  if (n >= MAX_LOGOS) throw new HttpError(429, "Too many logos waiting to be saved. Save or remove some sponsors first.");
  return store(db, id, "logo", mime, bytes, now);
}

export function setLeagueSponsors(db: DB, id: string, user: PublicUser, raw: unknown, now = Date.now()): Sponsor[] {
  const l = league(db, id);
  mustManage(db, l, user);
  const mine = db.prepare("SELECT 1 FROM league_uploads WHERE id = ? AND league_id = ? AND kind = 'logo'");
  const sponsors = checkSponsors(raw, (logo) => !!mine.get(logo, id));
  tx(db, () => {
    db.prepare("UPDATE leagues SET sponsors_json = ? WHERE id = ?").run(JSON.stringify(sponsors), id);
    clearLogos(db, id, logosIn(sponsors), logosIn(sponsorsOf(l)), now);
  });
  return sponsors;
}

/** A league file, if this person may see it. Anyone else gets the same answer as for a file that doesn't exist. */
export function leagueFile(db: DB, fileId: string, userId: string | undefined, invite: unknown): { mime: string; bytes: Uint8Array } {
  const f = db.prepare("SELECT league_id, kind, mime, bytes FROM league_uploads WHERE id = ?").get(fileId) as
    | { league_id: string; kind: string; mime: string; bytes: Uint8Array }
    | undefined;
  const l: LeagueRow | null = f ? league(db, f.league_id) : null;
  if (!f || !l) throw new HttpError(404, "File not found.");
  const manages = canManage(db, l, userId);
  const invited = typeof invite === "string" && invite !== "" && invite === l.invite_code;
  if (!manages && !invited && !isMember(db, l.id, userId)) throw new HttpError(404, "File not found.");
  // A logo that isn't saved to a sponsor yet is only the organizer's.
  if (!manages && f.kind === "logo" && !sponsorsOf(l).some((s) => s.logo === fileId)) throw new HttpError(404, "File not found.");
  return f;
}

type Req = Request & { user?: PublicUser | null };

export function mountLeagueMedia(app: Express, db: DB, opts: { fail: (res: Response, e: unknown) => void; uploadsPerUser?: number }) {
  const uploads = new AttemptLimiter(opts.uploadsPerUser ?? 60, 60 * 60_000);
  const L = "/api/leagues/:id";
  const idOf = (req: Request) => String(req.params.id);
  const run =
    (fn: (req: Req, user: PublicUser) => object | void, upload = false) =>
    (req: Req, res: Response) => {
      try {
        if (!req.user) throw new HttpError(401, "Sign in first.");
        mustManage(db, league(db, idOf(req)), req.user); // before the limit, so only real uploads count
        if (upload && !uploads.allow(req.user.id)) throw new HttpError(429, "Too many uploads. Try again in a while.");
        res.json({ ok: true, ...(fn(req, req.user) ?? {}) });
      } catch (e) {
        opts.fail(res, e);
      }
    };

  app.put(`${L}/flyer`, rawBody(MAX_FLYER_BYTES, "flyer"), run((req, u) => ({ flyer: setLeagueFlyer(db, idOf(req), u, req.body as Buffer, req.query.name) }), true));
  app.delete(`${L}/flyer`, run((req, u) => removeLeagueFlyer(db, idOf(req), u)));
  app.post(`${L}/logos`, rawBody(MAX_LOGO_BYTES, "logo"), run((req, u) => ({ id: addLeagueLogo(db, idOf(req), u, req.body as Buffer) }), true));
  app.put(`${L}/sponsors`, run((req, u) => ({ sponsors: setLeagueSponsors(db, idOf(req), u, (req.body as { sponsors?: unknown } | undefined)?.sponsors) })));

  // Private, unlike a tournament's files: only this person's browser keeps a copy, and not for long.
  app.get("/api/league-files/:id", (req: Req, res) => {
    try {
      sendFile(res, leagueFile(db, String(req.params.id), req.user?.id, req.query.invite), "private, max-age=3600");
    } catch (e) {
      opts.fail(res, e);
    }
  });
}
