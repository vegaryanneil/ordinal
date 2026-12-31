import { deleteAccount, deletionCheck } from "./accountDeletion";
import { TERMS_VERSION } from "../src/shared/legal";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import type { IncomingMessage, Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { TournamentState } from "../src/engine/types";
import { SERVICE_FEE_CENTS, type DirectorApplication, type Me, type Permission, type PublicUser, type StateMessage } from "../src/shared/api";
import {
  AttemptLimiter,
  consumeEmailToken,
  createEmailToken,
  createSession,
  isEmailVerified,
  markEmailVerified,
  setPassword,
  createUser,
  deleteSession,
  findUserByEmail,
  parseCookies,
  SESSION_COOKIE,
  GUEST_COOKIE,
  GUEST_DAYS,
  createGuestSession,
  endGuestSession,
  isGuestToken,
  userForToken,
  validateSignup,
  passwordProblem,
  emailTokenOwner,
  verifyPassword,
} from "./auth";
import {
  acceptInviteById,
  acceptInviteByToken,
  cancelInvite,
  clubDetail,
  clubForTournament,
  createClub,
  declineInvite,
  describeInvite,
  inviteToClub,
  myClubs,
  pendingInvitesFor,
  removeMember,
  setMemberRoles,
  updateClub,
} from "./clubs";
import { applyToDirect, clubChoices, decideApplication, myApplication, ownerAddresses, pendingApplications, pendingCount, readApplication, withdrawApplication } from "./applications";
import { clubRoleNames } from "../src/shared/clubs";
import type { DB } from "./db";
import { listNoShows, trackNoShows } from "./noShows";
import { checkInUndrawn, mySelfCheckIns, selfCheckIn, staffCode } from "./selfCheckin";
import { clubPayouts, dashboardLink, finishTestOnboarding, startOnboarding } from "./payouts";
import { emails, OutboxMailer, sendQuietly, type Mailer } from "./mail";
import { confirmPhone, MatchNotifier, notifySettings, removePhone, saveSignupPhone, signupPhoneProblem, startPhoneVerification, updateNotifySettings } from "./matchNotify";
import { OutboxSms, type SmsSender } from "./sms";
import { accountsInTournament, ratingHistoryForUser, ratingsForTournament, ratingsForUser, RatingService, setDupr } from "./ratings";
import type { PaymentProvider } from "./payments";
import type { PushService } from "./push";
import { addStandardDivisions, expireHolds, setBirthDate, setGender, signupAlerts, signupSnapshot } from "./registration";
import { mountMedia, rawBody } from "./media";
import { findPlayers, setPlace, topPlayers } from "./findPlayers";
import { placeProblem } from "../src/shared/address";
import { decidePhoto, dismissRejected, photoFor, photosToReview, photosWaiting, removePhotos, reportPhoto, uploadPhoto } from "./photos";
import { MAX_PHOTO_BYTES } from "../src/shared/photos";
import { mountLeagues } from "./leagues";
import { mountLeagueMedia } from "./leagueMedia";
import { mountRegistration, mountStripeWebhook, sendReceipt } from "./registrationRoutes";
import { sendOffers } from "./waitlistOffers";
import { discoverEvents, listClubs, setFollowClub, clubForUnsubscribe, unsubscribeFromClub } from "./discovery";
import { demoTournaments } from "./testPeople";
import { buildProfile, profileFor, profileForPlayer, setProfilePublic } from "./profiles";
import {
  addDirectorByEmail,
  applyAction,
  applyOwnerEmails,
  listUsers,
  requirePerm,
  roleIn,
  rolesIn,
  setSiteRole,
  siteRoleOf,
  audit,
  claimPlayer,
  createNewTournament,
  deleteTournament,
  HttpError,
  isDirector,
  runsEvents,
  linkedPlayerId,
  listDirectors,
  listTournamentIds,
  listTournaments,
  loadJson,
  tournamentIsDone,
  tournamentSignups,
  loadTournament,
  removeDirector,
  roster,
  tick,
} from "./tournaments";

// Live updates: every client watching a tournament gets the full new state
// after each change. Tournament documents are small (tens of KB), so sending
// the whole thing keeps clients simple and always consistent.
export class Hub {
  private subs = new Map<string, Set<WebSocket>>();
  /** Tournaments that exist (sockets for anything else are refused). */
  private known = new Set<string>();
  /** Called after each change with the previous and new state. */
  onChange?: (tournamentId: string, before: TournamentState, after: TournamentState) => void;
  prime(tournamentId: string) {
    this.known.add(tournamentId);
  }
  forget(tournamentId: string) {
    this.known.delete(tournamentId);
    for (const ws of this.subs.get(tournamentId) ?? []) ws.close();
    this.subs.delete(tournamentId);
  }
  /** Sockets that asked for compressed updates (?z=1). */
  private zipped = new WeakSet<WebSocket>();
  /** Messages sent and bytes on the wire, for monitoring. */
  stats = { messages: 0, bytes: 0 };
  /** Behind a proxy, read the client's address from X-Forwarded-For (the hop the proxy added). */
  trustProxy = false;
  /** Open sockets allowed per address. A venue's Wi-Fi can put hundreds of phones behind one. */
  socketsPerIp = 300;
  private perIp = new Map<string, number>();
  private clientIp(req: IncomingMessage) {
    return visitorIp(req, this.trustProxy);
  }
  /** Who may watch live updates (set by createApp: signed in or a guest). */
  allow?: (req: IncomingMessage) => boolean;
  attach(server: Server) {
    const wss = new WebSocketServer({
      server,
      path: "/api/ws",
      maxPayload: 1024,
      // Another website can't open a live-update socket with a visitor's cookies.
      verifyClient: ({ origin, req }: { origin?: string; req: IncomingMessage }) => {
        if (sameSiteOrigin(origin, req.headers.host)) return true;
        securityLog("cross-site socket blocked", { ip: this.clientIp(req), origin });
        return false;
      },
    });
    wss.on("connection", (ws, req: IncomingMessage) => {
      if (this.allow && !this.allow(req)) return ws.close(1008, "Sign in or continue as a guest");
      const url = new URL(req.url ?? "", "http://x");
      const tid = url.searchParams.get("tournament") ?? "";
      // Only real tournaments (every one is primed), and only so many sockets per address.
      if (!this.known.has(tid)) return ws.close(1008, "Unknown tournament");
      const ip = this.clientIp(req);
      const open = this.perIp.get(ip) ?? 0;
      if (open >= this.socketsPerIp) return ws.close(1013, "Too many connections");
      this.perIp.set(ip, open + 1);
      if (!this.subs.has(tid)) this.subs.set(tid, new Set());
      this.subs.get(tid)!.add(ws);
      if (url.searchParams.get("z") === "1") this.zipped.add(ws);
      ws.on("close", () => {
        const set = this.subs.get(tid);
        set?.delete(ws);
        if (set && !set.size) this.subs.delete(tid);
        const n = (this.perIp.get(ip) ?? 1) - 1;
        if (n > 0) this.perIp.set(ip, n);
        else this.perIp.delete(ip);
      });
      ws.on("message", () => {
        /* clients don't send anything; ignore */
      });
    });
    return wss;
  }
  /**
   * Sends the new state to everyone watching. It's serialized and gzipped
   * once per change, not once per watcher: a busy tournament can have
   * hundreds of phones on it, and the full state is tens of KB.
   */
  broadcast(msg: StateMessage, before?: TournamentState) {
    if (before && before !== msg.state) this.onChange?.(msg.tournamentId, before, msg.state);
    const subs = this.subs.get(msg.tournamentId);
    if (!subs?.size) return;
    const text = JSON.stringify(msg);
    let zip: Buffer | null = null;
    for (const ws of subs) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      // A phone that can't keep up (bad signal) gets skipped rather than queued: it catches up on the next change, or reloads when it reconnects.
      if (ws.bufferedAmount > 1_000_000) continue;
      if (this.zipped.has(ws)) {
        zip ??= gzipSync(text, { level: 6 });
        ws.send(zip, { binary: true });
        this.stats.bytes += zip.length;
      } else {
        ws.send(text);
        this.stats.bytes += text.length;
      }
      this.stats.messages++;
    }
  }

}

/**
 * Headers on every response (API and, in production, the web app itself).
 * The CSP allows only this site's own scripts, so an injected <script> or an
 * inline event handler won't run. Payment and onboarding pages are reached by
 * redirect, which the CSP doesn't restrict.
 */
export function securityHeaders(https: boolean): Record<string, string> {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    // React sets inline style attributes (club colours, chart sizes).
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    // Live updates use a WebSocket back to this same site.
    "connect-src 'self' ws: wss:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  return {
    "Content-Security-Policy": csp,
    "X-Frame-Options": "DENY", // older browsers that ignore frame-ancestors
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    ...(https ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
  };
}

/**
 * The visitor's address. Behind Fly, every request arrives from Fly's edge
 * proxy, and X-Forwarded-For's last entry is that proxy too, so the edge's
 * Fly-Client-IP header (which Fly sets itself, replacing any a visitor sends)
 * is the one to read. Off Fly, or without a proxy, the socket address is used.
 */
export function visitorIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const fly = String(req.headers["fly-client-ip"] ?? "").trim();
    if (/^[0-9a-f.:]{3,45}$/i.test(fly)) return fly;
    const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress ?? "";
}

/**
 * One line per suspicious event, all starting "[security]" so they're easy to
 * find in the server logs (fly logs | grep security). Emails are hashed and
 * nothing else personal is written: no passwords, names or phone numbers.
 */
export function securityLog(event: string, fields: { ip?: string; email?: string; [k: string]: string | number | undefined }) {
  const { email, ...rest } = fields;
  const parts = Object.entries(rest)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${JSON.stringify(String(v)).slice(0, 120)}`);
  if (email) parts.push(`email=${emailTag(email)}`);
  console.warn(`[security] ${event} ${parts.join(" ")}`.trim());
}

/** A short, stable tag for an email so repeated attempts on one account can be grouped without logging the address. */
export const emailTag = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 12);

/** True when a browser's Origin header is this same site (no Origin, as from apps and scripts, is allowed). */
export function sameSiteOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const tidOf = (req: Request) => String(req.params.tid);

type Req = Request & { user?: PublicUser | null; sessionToken?: string; guest?: boolean; guestToken?: string };

/**
 * API paths anyone may use without an account or a guest session: signing in and
 * up, password reset, email confirmation, invite links (opened before the person
 * has an account), the landing page's teaser and the session check itself.
 */
const OPEN_API: RegExp[] = [
  /^\/api\/auth\//,
  /^\/api\/me$/,
  /^\/api\/landing$/,
  /^\/api\/applications\/clubs$/, // club names, for the application form new people fill in
  /^\/api\/dev\//,
  /^\/api\/invites\/[^/]+$/,
  /^\/api\/club-invites\/[^/]+$/,
  /^\/api\/unsubscribe\/[^/]+$/, // stopping emails never needs an account
  /^\/api\/payments\/stripe\/webhook$/,
];

export interface AppOptions {
  secureCookies?: boolean;
  /** Payment provider; null means online payments are off. */
  payments?: PaymentProvider | null;
  /** Public base URL for payment redirects (defaults to the request's host). */
  publicUrl?: string;
  /** Other addresses for this site (www., the old fly.dev name): page visits there move to publicUrl (REDIRECT_HOSTS). */
  redirectHosts?: string[];
  /** Push notifications for followers; null/absent = off. */
  push?: PushService | null;
  /** Behind a reverse proxy (Fly, Render...): read client IP and https from X-Forwarded-* headers. */
  trustProxy?: boolean;
  /** Accounts with these emails are site owners (OWNER_EMAILS). */
  ownerEmails?: string[];
  /** Whether an email domain can receive mail (see emailDomain.ts); absent = not checked. */
  takesMail?: (domain: string) => Promise<boolean>;
  /** Outgoing email; null/absent = off. */
  mail?: Mailer | null;
  /** Outgoing texts; null/absent = off. */
  sms?: SmsSender | null;
  /** Ordinal's service fee per player per tournament or league season on online payments, in cents. */
  platformFeeCents?: number;
  /** How long to wait after a change before recalculating ratings (tests use 0). */
  ratingDelayMs?: number;
  /**
   * Refuse app data to people who are neither signed in nor guests (default on).
   * Feature tests turn it off so they can read as an anonymous visitor.
   */
  requireAccount?: boolean;
  /** Override abuse limits (tests). */
  limits?: { signupsPerIp?: number; loginsPerIp?: number; partnerEmailsPerUser?: number; socketsPerIp?: number; uploadsPerUser?: number; guestsPerIp?: number };
}

export function createApp(db: DB, opts: AppOptions = {}) {
  const app = express();
  const hub = new Hub();
  hub.trustProxy = !!opts.trustProxy;
  if (opts.limits?.socketsPerIp) hub.socketsPerIp = opts.limits.socketsPerIp;
  const limiter = new AttemptLimiter();
  // Per IP across every email: stops one machine trying a common password on many accounts.
  // Generous, because a whole venue's Wi-Fi can share one address.
  const loginIpLimiter = new AttemptLimiter(opts.limits?.loginsPerIp ?? 60, 15 * 60_000);
  // New accounts per IP: each one sends an email and runs a slow password hash.
  const signupLimiter = new AttemptLimiter(opts.limits?.signupsPerIp ?? 20, 60 * 60_000);
  const payments = opts.payments ?? null;
  const push = opts.push ?? null;
  const mail = opts.mail ?? null;
  const sms = opts.sms ?? null;
  const matchNotifier = new MatchNotifier(db, mail, sms, opts.publicUrl);
  const baseUrl = (req: Request) => opts.publicUrl ?? `${req.protocol}://${req.headers.host}`;
  for (const tid of listTournamentIds(db)) hub.prime(tid);
  listTournaments(db, undefined); // reads every tournament once now, so the first visitor doesn't wait
  const ratings = new RatingService(db, opts.ratingDelayMs ?? 2000);
  ratings.now();
  hub.onChange = (tid, before, after) => {
    ratings.schedule(); // results may have changed
    if (push)
      push.notify(tid, before, after).catch((e) => console.error("push notify failed", e));
    matchNotifier.notify(tid, before, after).catch((e) => console.error("match notify failed", e));
    };
  const pushLimiter = new AttemptLimiter(30, 10 * 60_000);
  const ownerEmails = opts.ownerEmails ?? [];
  applyOwnerEmails(db, ownerEmails);

  app.disable("x-powered-by");
  if (opts.trustProxy) app.set("trust proxy", 1); // exactly one proxy hop; don't trust client-supplied chains
  // Per-network limits and the security log need the visitor's own address, not Fly's proxy.
  app.use((req, _res, next) => {
    const ip = visitorIp(req, !!opts.trustProxy);
    Object.defineProperty(req, "ip", { value: ip, configurable: true });
    next();
  });
  app.use((_req, res, next) => {
    for (const [k, v] of Object.entries(securityHeaders(!!opts.secureCookies))) res.setHeader(k, v);
    next();
  });
  // One address for the site: visits to www. or the old address move to the main one, keeping the path.
  const redirectHosts = new Set((opts.redirectHosts ?? []).map((h) => h.toLowerCase()));
  if (opts.publicUrl && redirectHosts.size) {
    const target = new URL(opts.publicUrl).origin;
    app.use((req, res, next) => {
      const host = (req.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
      if (!redirectHosts.has(host) || (req.method !== "GET" && req.method !== "HEAD")) return next();
      res.redirect(301, target + req.originalUrl);
    });
  }
  // Signed by Stripe, not a browser: needs the raw body and no cookie/CSRF checks.
  mountStripeWebhook(app, db, payments, { mail, publicUrl: opts.publicUrl });
  app.use(express.json({ limit: "200kb" }));
  // API answers can hold personal details (phone, date of birth, gender): browsers and proxies mustn't keep copies.
  // Routes that are safe to cache (images, flyers) set their own Cache-Control after this.
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });

  // Sessions
  app.use((req: Req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    req.sessionToken = token;
    req.user = userForToken(db, token);
    const guestToken = parseCookies(req.headers.cookie)[GUEST_COOKIE];
    req.guestToken = guestToken;
    req.guest = !req.user && isGuestToken(db, guestToken);
    next();
  });

  // The hard lock: the app is for people with accounts, or guests who chose to look around.
  const requireAccount = opts.requireAccount ?? true;
  const hasAccess = (req: Req) => !requireAccount || !!req.user || !!req.guest;
  app.use("/api", (req: Req, res, next) => {
    if (hasAccess(req) || OPEN_API.some((re) => re.test(req.originalUrl.split("?")[0]))) return next();
    res.status(401).json({ ok: false, error: "Sign in or continue as a guest to use Ordinal.", needAccount: true });
  });
  hub.allow = (req) => {
    if (!requireAccount) return true;
    const cookies = parseCookies(req.headers.cookie);
    return !!userForToken(db, cookies[SESSION_COOKIE]) || isGuestToken(db, cookies[GUEST_COOKIE]);
  };

  // CSRF defence for cookie auth: writes must be JSON (forms can't send that
  // cross-site without a CORS preflight), and if the browser sends an Origin
  // it must be this site. File uploads are sent as the file's own type, which
  // forms can't send cross-site either.
  const UPLOAD_PATH = /^\/api\/tournaments\/[^/]+\/(flyer|logos)$|^\/api\/leagues\/[^/]+\/(flyer|logos)$|^\/api\/profiles\/me\/photo$/;
  const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf", "application/octet-stream"];
  app.use((req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD") return next();
    const upload = UPLOAD_PATH.test(req.path) && !!req.is(UPLOAD_TYPES);
    if (!upload && !req.is("application/json")) return res.status(415).json({ ok: false, error: "Send JSON." });
    const origin = req.headers.origin;
    if (!sameSiteOrigin(origin, req.headers.host)) {
      securityLog("cross-site request blocked", { ip: req.ip, origin, path: req.path });
      return res.status(403).json({ ok: false, error: "Cross-site request blocked." });
    }
    next();
  });

  const setSessionCookie = (res: Response, token: string, maxAgeMs: number) =>
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: !!opts.secureCookies, maxAge: maxAgeMs, path: "/" });

  const me = (req: Req, tid: string): Me => ({
    user: req.user ?? null,
    siteRole: siteRoleOf(db, req.user?.id),
    role: tid ? roleIn(db, tid, req.user?.id) : null,
    roles: tid ? rolesIn(db, tid, req.user?.id) : [],
    isDirector: !!tid && isDirector(db, tid, req.user?.id),
    runsEvents: runsEvents(db, req.user?.id),
    playerId: linkedPlayerId(db, tid, req.user?.id),
    clubs: myClubs(db, req.user?.id),
    club: tid ? clubForTournament(db, tid) : null,
    mail: mail?.name ?? null,
    texts: !!sms,
    ...(siteRoleOf(db, req.user?.id) === "owner" ? { pendingApplications: pendingCount(db), photosWaiting: photosWaiting(db) } : {}),
  });

  const sendVerifyEmail = (req: Request, user: PublicUser) => {
    if (!mail) return;
    const token = createEmailToken(db, user.id, "verify", user.email);
    sendQuietly(mail, emails.verify(user.email, user.name, `${baseUrl(req)}/verify/${token}`));
  };
  const emailLimiter = new AttemptLimiter(5, 60 * 60_000);

  // ---- Tournament Director applications ----
  /** Tells the site's owners someone applied. Waits until the person has confirmed their email. */
  const tellOwners = (req: Request, name: string, a: DirectorApplication) => {
    if (mail) for (const to of ownerAddresses(db)) sendQuietly(mail, emails.directorApplication(to, { name, club: a.clubName, isNew: !a.club, about: a.about, url: `${baseUrl(req)}/admin` }));
  };
  const sendApplication = (req: Request, u: PublicUser, input: unknown) => {
    const a = applyToDirect(db, u.id, input);
    audit(db, "", u.id, { type: "applyToDirect", id: a.id, club: a.clubName }, null);
    if (isEmailVerified(db, u.id)) tellOwners(req, u.name, a);
    return a;
  };
  const confirmEmail = (req: Request, userId: string) => {
    const already = isEmailVerified(db, userId);
    markEmailVerified(db, userId);
    const a = already ? null : myApplication(db, userId);
    if (a?.status !== "pending") return;
    tellOwners(req, (db.prepare("SELECT name FROM users WHERE id = ?").get(userId) as { name: string }).name, a);
  };

  // ---- Auth ----
  app.post("/api/auth/signup", async (req: Req, res) => {
    const { email = "", name = "", password = "", claimCode, tournamentId, acceptTerms, gender, phone, textAlerts, application, city, state } = req.body ?? {};
    if (gender != null && gender !== "" && gender !== "male" && gender !== "female") return res.status(400).json({ ok: false, error: "Choose male, female or prefer not to say." });
    if (![email, name, password].every((v) => typeof v === "string")) return res.status(400).json({ ok: false, error: "Invalid request." });
    if (acceptTerms !== true) return res.status(400).json({ ok: false, error: "Tick the box to agree to the Terms of Service and Privacy Policy." });
    if (!signupLimiter.allow(req.ip ?? "")) {
      securityLog("rate-limited", { ip: req.ip, what: "sign-up" });
      return res.status(429).json({ ok: false, error: "Too many new accounts from this network. Try again in an hour." });
    }
    // Before anything else about the form: someone who already has an account doesn't need to finish it.
    const taken = { ok: false, error: "You already have an account with this email.", accountExists: true };
    if (findUserByEmail(db, email)) return res.status(409).json(taken);
    const err = validateSignup(email, name, password);
    if (err) return res.status(400).json({ ok: false, error: err });
    // Reserved for the seeded demo accounts, which are marked as confirmed on start.
    if (/@courtside\.test$/i.test(email.trim())) return res.status(400).json({ ok: false, error: "That email domain is reserved for the demo. Use your own email." });
    const phoneErr = signupPhoneProblem(phone, textAlerts);
    if (phoneErr) return res.status(400).json({ ok: false, error: phoneErr });
    const placeErr = placeProblem({ city, state });
    if (placeErr) return res.status(400).json({ ok: false, error: placeErr });
    if (application != null) {
      try {
        readApplication(db, application);
      } catch (e) {
        return fail(res, e);
      }
    }
    const domain = email.trim().split("@").pop()!.toLowerCase();
    if (opts.takesMail && !(await opts.takesMail(domain))) return res.status(400).json({ ok: false, error: `We can't find an email service at ${domain}. Check your email for a typo.` });
    let user: PublicUser;
    try {
      user = await createUser(db, email, name, password);
    } catch (e) {
      if (findUserByEmail(db, email)) return res.status(409).json(taken); // sent twice at the same moment
      throw e;
    }
    db.prepare("UPDATE users SET terms_version = ?, terms_accepted_at = ?, gender = ? WHERE id = ?").run(TERMS_VERSION, Date.now(), gender || null, user.id);
    setPlace(db, user.id, { city, state });
    await saveSignupPhone(db, sms, user.id, phone, textAlerts === true);
    if (ownerEmails.length) applyOwnerEmails(db, ownerEmails);
    let claimError: string | null = null;
    if (typeof claimCode === "string" && claimCode.trim() && typeof tournamentId === "string") {
      try {
        claimPlayer(db, tournamentId, user.id, claimCode);
        ratings.schedule(); // results now belong to the account
      } catch (e) {
        claimError = e instanceof HttpError ? e.message : "Couldn't use that claim code.";
      }
    }
    deleteSession(db, req.sessionToken); // a fresh session: whatever this browser had before stops working
    const { token, maxAgeMs } = createSession(db, user.id);
    setSessionCookie(res, token, maxAgeMs);
    sendVerifyEmail(req, user);
    if (application != null) sendApplication(req, user, application);
    res.json({ ok: true, user, claimError });
  });

  app.post("/api/auth/login", async (req: Req, res) => {
    const { email = "", password = "" } = req.body ?? {};
    if (typeof email !== "string" || typeof password !== "string") return res.status(400).json({ ok: false, error: "Invalid request." });
    if (!limiter.allow(`${req.ip}|${email.toLowerCase()}`) || !loginIpLimiter.allow(req.ip ?? "")) {
      securityLog("rate-limited", { ip: req.ip, what: "sign-in", email });
      return res.status(429).json({ ok: false, error: "Too many attempts. Try again in a few minutes." });
    }
    const row = findUserByEmail(db, email);
    // Always run a hash so response time doesn't reveal whether the email exists.
    const ok = row ? await verifyPassword(password, row.password_hash) : (await verifyPassword(password, "scrypt$AAAA$AAAA"), false);
    if (!row || !ok) {
      securityLog("failed sign-in", { ip: req.ip, email, account: row ? "exists" : "none" });
      return res.status(401).json({ ok: false, error: "Email or password is incorrect." });
    }
    deleteSession(db, req.sessionToken); // a fresh session at every sign-in
    const { token, maxAgeMs } = createSession(db, row.id);
    setSessionCookie(res, token, maxAgeMs);
    res.json({ ok: true, user: { id: row.id, email: row.email, name: row.name } });
  });

  // ---- Email verification & password reset ----
  app.post("/api/auth/verify/send", (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    if (!mail) return res.status(503).json({ ok: false, error: "Email isn't set up on this site yet." });
    if (isEmailVerified(db, req.user.id)) return res.json({ ok: true, alreadyVerified: true });
    if (!emailLimiter.allow(`verify|${req.user.id}`)) return res.status(429).json({ ok: false, error: "We've sent a few already. Check your spam folder, or try again in an hour." });
    sendVerifyEmail(req, req.user);
    res.json({ ok: true });
  });

  // The link alone isn't enough: someone could sign up with another person's email and wait for them to
  // click it. Whoever confirms must also be signed in to that account, or know its password.
  app.post("/api/auth/verify", async (req: Req, res) => {
    const { token, password } = req.body ?? {};
    const expired = { ok: false, error: "This link has expired or was already used. Sign in and send a new one from your account page." };
    const owner = emailTokenOwner(db, token, "verify");
    if (!owner) return res.status(400).json(expired);
    const signedIn = req.user?.id === owner.userId;
    if (!signedIn) {
      if (typeof password !== "string" || !password) return res.status(401).json({ ok: false, needsPassword: true, email: owner.email, error: "Enter your password to confirm this email." });
      if (!limiter.allow(`${req.ip}|${owner.email.toLowerCase()}`)) {
        securityLog("rate-limited", { ip: req.ip, what: "email confirm", email: owner.email });
        return res.status(429).json({ ok: false, needsPassword: true, email: owner.email, error: "Too many attempts. Try again in a few minutes." });
      }
      const row = findUserByEmail(db, owner.email);
      if (!row || !(await verifyPassword(password, row.password_hash))) {
        securityLog("failed sign-in", { ip: req.ip, email: owner.email, account: "exists" });
        return res.status(401).json({ ok: false, needsPassword: true, email: owner.email, error: "That password isn't right." });
      }
    }
    const t = consumeEmailToken(db, token, "verify");
    if (!t) return res.status(400).json(expired);
    confirmEmail(req, t.userId);
    if (!signedIn) {
      // They just gave the password, so don't ask for it again.
      deleteSession(db, req.sessionToken);
      const s = createSession(db, t.userId);
      setSessionCookie(res, s.token, s.maxAgeMs);
    }
    if (ownerEmails.length) applyOwnerEmails(db, ownerEmails); // a confirmed owner address gets its role now
    res.json({ ok: true, email: t.email });
  });

  app.post("/api/auth/forgot", async (req: Req, res) => {
    const email = req.body?.email;
    if (typeof email !== "string" || !email.trim()) return res.status(400).json({ ok: false, error: "Enter your email." });
    if (!mail) return res.status(503).json({ ok: false, error: "Email isn't set up on this site yet, so passwords can't be reset by email. Ask the site owner for help." });
    if (!limiter.allow(`${req.ip}|forgot`) || !emailLimiter.allow(`reset|${email.trim().toLowerCase()}`)) {
      securityLog("rate-limited", { ip: req.ip, what: "password reset email", email });
      return res.status(429).json({ ok: false, error: "Too many requests. Try again later." });
    }
    const row = findUserByEmail(db, email);
    if (row) {
      const token = createEmailToken(db, row.id, "reset", row.email);
      sendQuietly(mail, emails.reset(row.email, row.name, `${baseUrl(req)}/reset/${token}`));
    }
    // Same answer either way, so this can't be used to find out who has an account.
    res.json({ ok: true });
  });

  app.post("/api/auth/reset", async (req: Req, res) => {
    const { token, password } = req.body ?? {};
    if (!limiter.allow(`${req.ip}|reset`)) {
      securityLog("rate-limited", { ip: req.ip, what: "password reset" });
      return res.status(429).json({ ok: false, error: "Too many attempts. Try again in a few minutes." });
    }
    const owner = emailTokenOwner(db, token, "reset");
    const weak = passwordProblem(password, owner?.email, owner?.name);
    if (weak) return res.status(400).json({ ok: false, error: weak });
    const t = consumeEmailToken(db, token, "reset");
    if (!t) return res.status(400).json({ ok: false, error: "This reset link has expired or was already used. Ask for a new one." });
    await setPassword(db, t.userId, password); // also signs out every other device
    confirmEmail(req, t.userId); // the link proves they read this inbox
    if (ownerEmails.length) applyOwnerEmails(db, ownerEmails);
    deleteSession(db, req.sessionToken); // whoever was signed in on this browser before is signed out
    const s = createSession(db, t.userId);
    setSessionCookie(res, s.token, s.maxAgeMs);
    res.json({ ok: true });
  });

  // ---- Development mail viewer ----
  app.get("/api/dev/mail", (req: Req, res) => {
    if (!(mail instanceof OutboxMailer)) return res.status(404).json({ ok: false, error: "Not found." });
    // On a deployed test site the outbox holds other people's reset links: owners only.
    if (opts.secureCookies && siteRoleOf(db, req.user?.id) !== "owner") return res.status(403).json({ ok: false, error: "Only site owners can see the test outbox." });
    res.json({ ok: true, emails: mail.list() });
  });

  app.get("/api/dev/sms", (req: Req, res) => {
    if (!(sms instanceof OutboxSms)) return res.status(404).json({ ok: false, error: "Not found." });
    if (opts.secureCookies && siteRoleOf(db, req.user?.id) !== "owner") return res.status(403).json({ ok: false, error: "Only site owners can see the test outbox." });
    res.json({ ok: true, texts: sms.list() });
  });

  // ---- Match notifications (email and text) ----
  const phoneLimiter = new AttemptLimiter(4, 60 * 60_000);
  const notifyRoute =
    (fn: (req: Req, userId: string) => unknown | Promise<unknown>) =>
    async (req: Req, res: Response) => {
      if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
      try {
        const extra = await fn(req, req.user.id);
        res.json({ ok: true, ...(extra && typeof extra === "object" ? extra : {}), settings: notifySettings(db, req.user.id, mail, sms) });
      } catch (e) {
        if (e instanceof HttpError) return res.status(e.status).json({ ok: false, error: e.message });
        throw e;
      }
    };
  app.get("/api/notify", notifyRoute(() => null));
  app.put("/api/notify", notifyRoute((req, uid) => updateNotifySettings(db, uid, req.body)));
  app.post(
    "/api/notify/phone",
    notifyRoute(async (req, uid) => {
      if (!phoneLimiter.allow(uid)) throw new HttpError(429, "Too many codes sent. Try again in an hour.");
      return { sentTo: await startPhoneVerification(db, sms, uid, req.body?.phone, req.body?.consent) };
    }),
  );
  app.post("/api/notify/phone/confirm", notifyRoute((req, uid) => confirmPhone(db, uid, req.body?.code)));
  app.delete("/api/notify/phone", notifyRoute((_req, uid) => removePhone(db, uid)));

  // ---- Ordinal Rating System ----
  app.get("/api/ratings/me", (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in to see your rating." });
    res.json({ ok: true, ...ratingsForUser(db, req.user.id) });
  });

  app.get("/api/ratings/me/history", (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in to see your rating." });
    const kind = req.query.kind === "singles" ? "singles" : "doubles";
    res.json({ ok: true, ...ratingHistoryForUser(db, req.user.id, kind) });
  });

  app.put("/api/ratings/me/dupr", async (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    try {
      setDupr(db, req.user.id, req.body);
      await ratings.refresh(); // a new starting point changes every rating after it
      res.json({ ok: true, ...ratingsForUser(db, req.user.id) });
    } catch (e) {
      fail(res, e);
    }
  });

  // Gender: only used to check men's and women's divisions. Null = prefer not to say.
  app.put("/api/ratings/me/gender", (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    try {
      setGender(db, req.user.id, req.body?.gender);
      res.json({ ok: true, ...ratingsForUser(db, req.user.id) });
    } catch (e) {
      fail(res, e);
    }
  });

  // Date of birth: only used to check divisions' age limits.
  app.put("/api/ratings/me/birth-date", (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    try {
      setBirthDate(db, req.user.id, req.body?.birthDate);
      res.json({ ok: true, ...ratingsForUser(db, req.user.id) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/tournaments/:tid/ratings", (req: Req, res) => {
    const t = loadTournament(db, tidOf(req));
    if (!t) return res.status(404).json({ ok: false, error: "Tournament not found." });
    res.json({ ok: true, players: ratingsForTournament(db, tidOf(req), t.state, req.user?.id), accounts: accountsInTournament(db, tidOf(req)) });
  });

  // Self-serve account deletion (see server/accountDeletion.ts for what's erased and what stays).
  app.get("/api/account/deletion", (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    res.json({ ok: true, ...deletionCheck(db, req.user.id) });
  });
  app.post("/api/account/delete", async (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    const password = req.body?.password;
    if (typeof password !== "string" || !password) return res.status(400).json({ ok: false, error: "Enter your password to delete your account." });
    if (!limiter.allow(`${req.ip}|delete|${req.user.id}`)) {
      securityLog("rate-limited", { ip: req.ip, what: "delete account", user: req.user.id });
      return res.status(429).json({ ok: false, error: "Too many attempts. Try again in a few minutes." });
    }
    const row = findUserByEmail(db, req.user.email);
    if (!row || !(await verifyPassword(password, row.password_hash))) {
      securityLog("wrong password on delete account", { ip: req.ip, user: req.user.id });
      return res.status(401).json({ ok: false, error: "That password isn't right." });
    }
    try {
      deleteAccount(db, req.user.id);
      audit(db, "", req.user.id, { type: "deleteAccount" }, null);
    } catch (e) {
      return fail(res, e);
    }
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    await ratings.refresh(); // their results now count as guest ratings in each tournament
    res.json({ ok: true });
  });

  app.post("/api/auth/logout", (req: Req, res) => {
    deleteSession(db, req.sessionToken);
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    endGuestSession(db, req.guestToken);
    res.clearCookie(GUEST_COOKIE, { path: "/" });
    res.json({ ok: true });
  });

  // "Continue as a guest": read-only access without an account.
  // Same ceiling as live connections: a shared bracket link can bring a whole venue's Wi-Fi at once.
  const guestLimiter = new AttemptLimiter(opts.limits?.guestsPerIp ?? 300, 60 * 60_000);
  app.post("/api/auth/guest", (req: Req, res) => {
    if (req.user) return res.json({ ok: true });
    if (req.guest) return res.json({ ok: true });
    if (!guestLimiter.allow(req.ip ?? "")) return res.status(429).json({ ok: false, error: "Too many guest visits from this network. Try again later." });
    const token = createGuestSession(db);
    res.cookie(GUEST_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: !!opts.secureCookies, maxAge: GUEST_DAYS * 86_400_000, path: "/" });
    res.json({ ok: true });
  });

  // Landing page teaser: up to three tournaments open for registration, with only what the cards show.
  app.get("/api/landing", (_req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const open = listTournaments(db, undefined)
      // Real events only: the demo has its own "look around" link, and isn't a tournament anyone can enter.
      .filter((t) => !t.isDemo && t.registrationOpen && (!t.endDate || t.endDate >= today))
      .sort((a, b) => (a.startDate ?? "9").localeCompare(b.startDate ?? "9"))
      .slice(0, 3)
      .map((t) => ({ id: t.id, name: t.name, dates: t.dates, venue: t.venue, address: t.address, brackets: t.brackets, players: t.players }));
    res.json(open);
  });

  app.get("/api/me", (req: Req, res) => {
    // Without access, say nothing about any one tournament.
    const tid = typeof req.query.tournament === "string" && hasAccess(req) ? req.query.tournament : "";
    res.json({ ...me(req, tid), guest: !!req.guest });
  });

  // ---- Tournaments ----
  const fail = (res: Response, e: unknown) => {
    if (!(e instanceof HttpError)) console.error(e);
    res.status(e instanceof HttpError ? e.status : 500).json({ ok: false, error: e instanceof HttpError ? e.message : "Something went wrong." });
  };
  /** Checks the tournament exists and the user's role allows this. Sends the error and returns false if not. */
  const allowed = (req: Req, res: Response, perm: Permission) => {
    if (!loadTournament(db, tidOf(req))) return res.status(404).json({ ok: false, error: "Tournament not found." }), false;
    try {
      requirePerm(db, tidOf(req), req.user?.id, perm);
      return true;
    } catch (e) {
      return fail(res, e), false;
    }
  };
  const createLimiter = new AttemptLimiter(10, 60 * 60_000);
  const auditFailLimiter = new AttemptLimiter(200, 60 * 60_000);

  app.get("/api/tournaments", (req: Req, res) => {
    res.json(listTournaments(db, req.user?.id));
  });

  app.post("/api/tournaments", (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in to create a tournament." });
    try {
      // Counted only once the form is valid, so fixing a mistake (say, a ZIP code) doesn't use up an attempt.
      const t = createNewTournament(db, req.user, req.body, Date.now(), () => createLimiter.allow(req.user!.id));
      // Every new tournament starts with the standard brackets; directors remove what they don't run.
      if (req.body?.standardBrackets !== false) addStandardDivisions(db, t.id);
      hub.prime(t.id);
      audit(db, t.id, req.user.id, { type: "createTournament", input: req.body }, null);
      res.json({ ok: true, tournament: t });
    } catch (e) {
      fail(res, e);
    }
  });

  app.delete("/api/tournaments/:tid", (req: Req, res) => {
    if (!allowed(req, res, "tournament.delete")) return;
    const t = loadTournament(db, tidOf(req))!;
    if (typeof req.body?.confirmName !== "string" || req.body.confirmName.trim() !== t.state.name.trim())
      return res.status(400).json({ ok: false, error: "Type the tournament's name exactly to confirm." });
    try {
      deleteTournament(db, tidOf(req));
      ratings.schedule();
      hub.forget(tidOf(req));
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/tournaments/:tid/directors", (req: Req, res) => {
    if (!allowed(req, res, "staff.view")) return;
    res.json({ ok: true, directors: listDirectors(db, tidOf(req)) });
  });

  app.post("/api/tournaments/:tid/directors", (req: Req, res) => {
    if (!allowed(req, res, "staff.view")) return;
    try {
      const d = addDirectorByEmail(db, tidOf(req), req.user!.id, req.body?.email, req.body?.role);
      audit(db, tidOf(req), req.user!.id, { type: "setStaffRole", userId: d.userId, role: d.role }, null);
      res.json({ ok: true, directors: listDirectors(db, tidOf(req)) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.delete("/api/tournaments/:tid/directors/:userId", (req: Req, res) => {
    if (!allowed(req, res, "staff.view")) return;
    try {
      removeDirector(db, tidOf(req), req.user!.id, req.params.userId);
      audit(db, tidOf(req), req.user!.id, { type: "removeDirector", userId: req.params.userId }, null);
      res.json({ ok: true, directors: listDirectors(db, tidOf(req)) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/tournaments/:tid", (req, res) => {
    const t = loadJson(db, tidOf(req));
    if (!t) return res.status(404).json({ ok: false, error: "Tournament not found." });
    // The stored JSON is the state as-is, so it's sent without serializing it again.
    res.type("json").send(`{"version":${t.version},"demo":${demoTournaments(db).has(tidOf(req))},"state":${t.json}}`);
  });
  app.get("/api/tournaments/:tid/signups", (req, res) => {
    try {
      res.json({ ok: true, brackets: tournamentSignups(db, tidOf(req)) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.post("/api/tournaments/:tid/actions", (req: Req, res) => {
    const tid = tidOf(req);
    try {
      const out = applyAction(db, tid, req.user ?? null, req.body);
      audit(db, tid, req.user?.id ?? null, req.body, null);
      hub.broadcast({ type: "state", tournamentId: tid, version: out.version, state: out.state }, out.before);
      res.json({ ok: true, version: out.version, state: out.state, message: out.message });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      const error = e instanceof HttpError ? e.message : "Something went wrong.";
      if (!(e instanceof HttpError)) console.error(e);
      // Record refused actions only for signed-in users on real tournaments, and only so
      // many per hour: otherwise anyone could fill the disk with junk audit rows.
      if (req.user && status !== 404 && auditFailLimiter.allow(req.user.id)) audit(db, tid, req.user.id, req.body, error);
      res.status(status).json({ ok: false, error });
    }
  });

  app.post("/api/tournaments/:tid/claim", (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    const code = req.body?.code;
    if (typeof code !== "string") return res.status(400).json({ ok: false, error: "Enter a claim code." });
    try {
      const playerId = claimPlayer(db, tidOf(req), req.user.id, code);
      ratings.schedule(); // results now belong to the account
      res.json({ ok: true, playerId, me: me(req, tidOf(req)) });
    } catch (e) {
      res.status(e instanceof HttpError ? e.status : 500).json({ ok: false, error: e instanceof HttpError ? e.message : "Something went wrong." });
    }
  });

  app.get("/api/tournaments/:tid/checkin", (req: Req, res) => {
    if (!allowed(req, res, "checkin")) return;
    const t = loadTournament(db, tidOf(req))!;
    res.json({ ok: true, waits: listNoShows(db, tidOf(req), t.state, Date.now()), today: staffCode(db, tidOf(req)) });
  });

  app.post("/api/tournaments/:tid/checkin", (req: Req, res) => {
    if (!allowed(req, res, "checkin")) return;
    try {
      const on = req.body?.checkedIn !== false;
      const today = checkInUndrawn(db, tidOf(req), req.body?.userId, on);
      audit(db, tidOf(req), req.user!.id, { type: "checkInUndrawn", userId: req.body?.userId, checkedIn: on }, null);
      res.json({ ok: true, today });
    } catch (e) {
      fail(res, e);
    }
  });

  // Players checking themselves in with the desk's code, on the day their bracket starts.
  app.get("/api/my/check-ins", (req: Req, res) => {
    if (!req.user) return res.json({ ok: true, checkIns: [] });
    res.json({ ok: true, checkIns: mySelfCheckIns(db, req.user.id) });
  });
  const codeLimiter = new AttemptLimiter(10, 15 * 60_000); // 90,000 codes, so guessing isn't practical
  app.post("/api/tournaments/:tid/self-check-in", (req: Req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    const tid = tidOf(req);
    if (!codeLimiter.allow(`${tid}|${req.user.id}`)) return res.status(429).json({ ok: false, error: "Too many tries. Ask the check-in desk, or try again in 15 minutes." });
    try {
      const { entry, applied } = selfCheckIn(db, tid, req.user.id, req.body?.code);
      audit(db, tid, req.user.id, { type: "selfCheckIn" }, null);
      if (applied) hub.broadcast({ type: "state", tournamentId: tid, version: applied.version, state: applied.state }, applied.before);
      res.json({ ok: true, checkIn: entry });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/tournaments/:tid/roster", (req: Req, res) => {
    if (!allowed(req, res, "players.codes")) return;
    res.json(roster(db, tidOf(req)));
  });

  // ---- Site owner: users and their roles ----
  const ownerOnly = (req: Req, res: Response) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." }), false;
    if (siteRoleOf(db, req.user.id) !== "owner") return res.status(403).json({ ok: false, error: "Only the site owner can do that." }), false;
    return true;
  };
  app.get("/api/admin/users", (req: Req, res) => {
    if (!ownerOnly(req, res)) return;
    res.json({ ok: true, users: listUsers(db, req.query.q) });
  });
  app.put("/api/admin/users/:userId", (req: Req, res) => {
    if (!ownerOnly(req, res)) return;
    try {
      setSiteRole(db, req.user!.id, req.params.userId, req.body?.siteRole);
      audit(db, "", req.user!.id, { type: "setSiteRole", userId: req.params.userId, siteRole: req.body?.siteRole ?? null }, null);
      res.json({ ok: true, users: listUsers(db, req.body?.q) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/admin/applications", (req: Req, res) => {
    if (!ownerOnly(req, res)) return;
    res.json({ ok: true, applications: pendingApplications(db, req.user!.id, !!mail), clubs: clubChoices(db) });
  });
  app.post("/api/admin/applications/:id", (req: Req, res) => {
    if (!ownerOnly(req, res)) return;
    try {
      const { application: a, user } = decideApplication(db, req.user!.id, req.params.id, req.body, !!mail);
      audit(db, "", req.user!.id, { type: "decideApplication", id: a.id, userId: user.id, status: a.status, club: a.club?.slug ?? null }, null);
      if (mail)
        sendQuietly(
          mail,
          emails.applicationAnswer(user.email, {
            name: user.name,
            club: a.clubName,
            approved: a.status === "approved",
            note: a.note,
            url: a.status === "approved" && a.club ? `${baseUrl(req)}/clubs/${a.club.slug}` : `${baseUrl(req)}/apply`,
          }),
        );
      res.json({ ok: true, applications: pendingApplications(db, req.user!.id, !!mail), clubs: clubChoices(db) });
    } catch (e) {
      fail(res, e);
    }
  });

  // ---- Clubs (organizations) ----
  const clubLimiter = new AttemptLimiter(5, 60 * 60_000);
  const inviteLimiter = new AttemptLimiter(30, 60 * 60_000);
  /** Runs fn for a signed-in user, sending its result or the error. */
  const signedIn = (fn: (req: Req, user: PublicUser) => unknown) => (req: Req, res: Response) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    try {
      res.json({ ok: true, ...(fn(req, req.user) as object) });
    } catch (e) {
      fail(res, e);
    }
  };

  // Applying to be a Tournament Director; the site owner answers above. New people apply as they sign up (/api/auth/signup).
  app.get("/api/applications/clubs", (_req, res) => {
    res.json({ ok: true, clubs: clubChoices(db) });
  });
  app.get("/api/applications/mine", signedIn((_req, u) => ({ application: myApplication(db, u.id), clubs: clubChoices(db) })));
  app.post(
    "/api/applications",
    signedIn((req, u) => ({ application: sendApplication(req, u, req.body) })),
  );
  app.delete("/api/applications/mine", signedIn((_req, u) => (withdrawApplication(db, u.id), { application: myApplication(db, u.id) })));

  app.get("/api/clubs/mine", signedIn((_req, u) => ({ clubs: myClubs(db, u.id), invites: pendingInvitesFor(db, u) })));
  app.post(
    "/api/clubs",
    signedIn((req, u) => {
      // Everyone else applies first (/apply), and the owner's yes starts the club.
      if (siteRoleOf(db, u.id) !== "owner") throw new HttpError(403, "Apply to be a Tournament Director first. Your club starts once you're approved.");
      if (!clubLimiter.allow(u.id)) throw new HttpError(429, "Too many new clubs. Try again later.");
      const club = createClub(db, u.id, req.body);
      audit(db, "", u.id, { type: "createClub", slug: club.slug }, null);
      return { club };
    }),
  );
  /** Writes a change that already went through to the audit log, and passes its result along. */
  const audited = <T,>(u: PublicUser, action: unknown, result: T): T => (audit(db, "", u.id, action, null), result);
  app.get("/api/clubs/:slug", (req: Req, res) => {
    try {
      const club = clubDetail(db, req.params.slug, req.user?.id);
      const card = listClubs(db, req.user?.id).find((c) => c.slug === club.slug);
      res.json({ ok: true, club, follow: { following: !!card?.following, followers: card?.followers ?? 0 } });
    } catch (e) {
      fail(res, e);
    }
  });
  app.put("/api/clubs/:slug", signedIn((req, u) => ({ club: updateClub(db, req.params.slug, u.id, req.body) })));
  app.put("/api/clubs/:slug/members/:userId", signedIn((req, u) => ({ members: audited(u, { type: "setMemberRoles", slug: req.params.slug, userId: req.params.userId, roles: req.body?.roles }, setMemberRoles(db, req.params.slug, u.id, req.params.userId, req.body?.roles)) })));
  app.delete("/api/clubs/:slug/members/:userId", signedIn((req, u) => ({ members: audited(u, { type: "removeMember", slug: req.params.slug, userId: req.params.userId }, removeMember(db, req.params.slug, u.id, req.params.userId)) })));
  app.post(
    "/api/clubs/:slug/invites",
    signedIn((req, u) => {
      if (!inviteLimiter.allow(u.id)) throw new HttpError(429, "Too many invites. Try again later.");
      const inv = inviteToClub(db, req.params.slug, u.id, req.body?.email, req.body?.roles);
      const url = `${baseUrl(req)}/clubs/join/${inv.token}`;
      if (mail) sendQuietly(mail, emails.clubInvite(inv.email, { inviter: inv.inviter, club: inv.club.name, role: clubRoleNames(inv.roles), url }));
      audit(db, "", u.id, { type: "inviteToClub", slug: inv.club.slug, email: inv.email, roles: inv.roles }, null);
      // Without email, admins copy the link themselves.
      return { invites: inv.invites, link: mail ? null : url };
    }),
  );
  app.delete("/api/clubs/:slug/invites/:inviteId", signedIn((req, u) => ({ invites: cancelInvite(db, req.params.slug, u.id, req.params.inviteId) })));
  app.get("/api/club-invites/:token", (req: Req, res) => {
    try {
      res.json({ ok: true, invite: describeInvite(db, req.params.token, req.user?.email) });
    } catch (e) {
      fail(res, e);
    }
  });
  app.post("/api/club-invites/:token/accept", signedIn((req, u) => ({ club: acceptInviteByToken(db, req.params.token, u) })));
  app.post("/api/club-invites/pending/:inviteId/accept", signedIn((req, u) => ({ club: acceptInviteById(db, req.params.inviteId, u) })));
  app.delete("/api/club-invites/pending/:inviteId", signedIn((req, u) => (declineInvite(db, req.params.inviteId, u), {})));

  // ---- Player discovery: event finder, club follows, profiles ----
  app.get("/api/discover", (req: Req, res) => {
    res.json({ ok: true, events: discoverEvents(db), clubs: listClubs(db, req.user?.id) });
  });
  // The link in a club's emails: one page, one button, no sign-in (CAN-SPAM). Only the button stops them, so a mail scanner opening the link doesn't.
  app.get("/api/unsubscribe/:token", (req, res) => {
    res.json({ ok: true, club: clubForUnsubscribe(db, req.params.token) });
  });
  app.post("/api/unsubscribe/:token", (req, res) => {
    unsubscribeFromClub(db, req.params.token);
    res.json({ ok: true });
  });
  app.put(
    "/api/clubs/:slug/follow",
    signedIn((req, u) => setFollowClub(db, u.id, req.params.slug, req.body?.follow !== false)),
  );
  app.get("/api/profiles/:id", (req: Req, res) => {
    const id = req.params.id === "me" ? req.user?.id : String(req.params.id);
    if (!id) return res.status(401).json({ ok: false, error: "Sign in to see your profile." });
    try {
      res.json({ ok: true, profile: profileFor(db, id, req.user?.id) });
    } catch (e) {
      fail(res, e);
    }
  });
  app.put(
    "/api/profiles/me",
    signedIn((req, u) => {
      setProfilePublic(db, u.id, req.body?.public);
      return { profile: buildProfile(db, u.id, u.id) };
    }),
  );
  app.put(
    "/api/profiles/me/place",
    signedIn((req, u) => {
      setPlace(db, u.id, req.body);
      return { profile: buildProfile(db, u.id, u.id) };
    }),
  );
  // Enough for typing a lot of searches, not for copying out every player.
  const playerSearches = new AttemptLimiter(300, 10 * 60_000);
  app.get(
    "/api/players/top",
    signedIn((req, u) => {
      if (!playerSearches.allow(u.id)) throw new HttpError(429, "Too many searches. Try again in a few minutes.");
      return topPlayers(db, u.id, req.query);
    }),
  );
  app.get(
    "/api/players",
    signedIn((req, u) => {
      if (!playerSearches.allow(u.id)) throw new HttpError(429, "Too many searches. Try again in a few minutes.");
      return findPlayers(db, u.id, req.query);
    }),
  );
  // ---- Profile photos: nobody else sees one until a site owner approves it ----
  const photoUploads = new AttemptLimiter(10, 60 * 60_000);
  const photoReports = new AttemptLimiter(20, 60 * 60_000);
  /** Emails the owners when the list to review goes from empty to not. */
  const andTellOwners = (req: Request, change: () => void) => {
    const before = photosWaiting(db);
    change();
    if (mail && !before && photosWaiting(db)) for (const to of ownerAddresses(db)) sendQuietly(mail, emails.photosWaiting(to, { url: `${baseUrl(req)}/admin?tab=photos` }));
  };
  app.put(
    "/api/profiles/me/photo",
    (req: Req, res, next) => (req.user ? next() : void res.status(401).json({ ok: false, error: "Sign in first." })),
    rawBody(MAX_PHOTO_BYTES, "photo"),
    signedIn((req, u) => {
      if (!photoUploads.allow(u.id)) throw new HttpError(429, "Too many photos. Try again in an hour.");
      andTellOwners(req, () => uploadPhoto(db, u.id, req.body));
      return { profile: buildProfile(db, u.id, u.id) };
    }),
  );
  app.delete(
    "/api/profiles/me/photo",
    signedIn((req, u) => {
      if (req.body?.dismiss === true) dismissRejected(db, u.id);
      else removePhotos(db, u.id);
      return { profile: buildProfile(db, u.id, u.id) };
    }),
  );
  app.get("/api/photos/:id", (req: Req, res) => {
    try {
      const bytes = photoFor(db, String(req.params.id), { id: req.user?.id, owner: siteRoleOf(db, req.user?.id) === "owner" });
      // Never kept by browsers, so a photo that's taken down is gone everywhere at once.
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
      res.end(bytes);
    } catch (e) {
      fail(res, e);
    }
  });
  app.post(
    "/api/photos/:id/report",
    signedIn((req, u) => {
      if (!photoReports.allow(u.id)) throw new HttpError(429, "Too many reports. Try again in an hour.");
      andTellOwners(req, () => reportPhoto(db, String(req.params.id), u.id, req.body?.reason));
      return {};
    }),
  );
  app.get("/api/admin/photos", (req: Req, res) => {
    if (!ownerOnly(req, res)) return;
    res.json({ ok: true, photos: photosToReview(db) });
  });
  app.post("/api/admin/photos/:id", (req: Req, res) => {
    if (!ownerOnly(req, res)) return;
    try {
      const userId = decidePhoto(db, String(req.params.id), req.user!.id, req.body);
      audit(db, "", req.user!.id, { type: "decidePhoto", userId, approve: req.body.approve, reason: req.body.approve ? null : req.body.reason }, null);
      res.json({ ok: true, photos: photosToReview(db) });
    } catch (e) {
      fail(res, e);
    }
  });
  app.get("/api/tournaments/:tid/players/:playerId/profile", (req: Req, res) => {
    res.json({ ok: true, ...profileForPlayer(db, tidOf(req), String(req.params.playerId), req.user?.id) });
  });

  // ---- Club payouts (Stripe Connect) ----
  const feeCents = opts.platformFeeCents ?? SERVICE_FEE_CENTS;
  const signedInAsync = (fn: (req: Req, user: PublicUser) => Promise<unknown>) => async (req: Req, res: Response) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Sign in first." });
    try {
      res.json({ ok: true, ...((await fn(req, req.user)) as object) });
    } catch (e) {
      fail(res, e);
    }
  };
  app.get("/api/clubs/:slug/payouts", signedInAsync(async (req, u) => ({ payouts: await clubPayouts(db, req.params.slug, u.id, payments, feeCents) })));
  app.post(
    "/api/clubs/:slug/payouts/onboard",
    signedInAsync(async (req, u) => {
      const url = await startOnboarding(db, req.params.slug, u, payments, baseUrl(req));
      audit(db, "", u.id, { type: "startPayoutOnboarding", slug: req.params.slug }, null);
      return { url };
    }),
  );
  app.post("/api/clubs/:slug/payouts/dashboard", signedInAsync(async (req, u) => ({ url: await dashboardLink(db, req.params.slug, u.id, payments) })));
  app.post(
    "/api/payments/test/connect/:slug",
    signedIn((req, u) => {
      finishTestOnboarding(db, req.params.slug, u.id, payments);
      return {};
    }),
  );

  mountMedia(app, db, hub, { uploadsPerUser: opts.limits?.uploadsPerUser });
  mountLeagues(app, db, { fail, mail, publicUrl: opts.publicUrl, onChange: () => ratings.schedule(), payments, platformFeeCents: feeCents, receipt: (orderId, base) => sendReceipt(db, mail, orderId, base) });
  mountLeagueMedia(app, db, { fail, uploadsPerUser: opts.limits?.uploadsPerUser });
  ratings.schedule(); // league games, now that their tables are ready
  mountRegistration(app, db, hub, payments, { publicUrl: opts.publicUrl, push, mail, sms, platformFeeCents: feeCents, partnerEmailsPerUser: opts.limits?.partnerEmailsPerUser });

  // ---- Push notifications (no account needed) ----
  app.get("/api/push/key", (_req, res) => {
    if (!push) return res.json({ ok: false, error: "Push notifications aren't set up on this server." });
    res.json({ ok: true, publicKey: push.sender.publicKey });
  });
  app.post("/api/push/subscribe", (req: Req, res) => {
    if (!push) return res.status(503).json({ ok: false, error: "Push notifications aren't set up on this server." });
    if (!pushLimiter.allow(req.ip ?? "")) return res.status(429).json({ ok: false, error: "Too many requests. Try again in a few minutes." });
    try {
      const tid = typeof req.body?.tournamentId === "string" ? req.body.tournamentId : "";
      if (!loadTournament(db, tid)) throw new HttpError(404, "Tournament not found.");
      res.json({ ok: true, ...push.subscribe(req.body, linkedPlayerId(db, tid, req.user?.id)) });
    } catch (e) {
      res.status(e instanceof HttpError ? e.status : 500).json({ ok: false, error: e instanceof HttpError ? e.message : "Something went wrong." });
    }
  });
  app.post("/api/push/unsubscribe", (req, res) => {
    push?.unsubscribe(req.body?.endpoint);
    res.json({ ok: true });
  });

  app.use("/api", (_req, res) => res.status(404).json({ ok: false, error: "Not found." }));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    const status = (err as { status?: number }).status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ ok: false, error: status === 400 ? "Invalid request." : "Something went wrong." });
  });

  /** Check-in reminders: first when a match is waiting on someone, then a last call at the no-show time. */
  const nudgeNoShows = async (tid: string, now: number) => {
    const t = loadTournament(db, tid);
    if (!t) return;
    try {
      for (const n of trackNoShows(db, tid, t.state, now)) {
        await matchNotifier.notifyPlayer(tid, t.state.name, n.playerId, n.notice, now);
        if (push)
          await push.notifyPlayer(tid, n.playerId, { title: t.state.name, body: `${n.notice.text}. ${n.notice.details.join(" ")}`, url: n.notice.path, tag: `${tid}:${n.notice.tag}` }, now);
      }
    } catch (e) {
      console.error("no-show alerts failed", e);
    }
  };

  /** Auto-confirm, court dispatch and registration holds for every tournament; broadcasts changes. */
  const runTick = async (now = Date.now()) => {
    const signupsBefore = push ? signupSnapshot(db) : null;
    let n = 0;
    for (const tid of listTournamentIds(db)) {
      // Let waiting requests in between tournaments: this loop covers every tournament on the server.
      if (++n % 20 === 0) await new Promise((r) => setImmediate(r));
      const out = tick(db, tid, now);
      if (out) hub.broadcast({ type: "state", tournamentId: tid, version: out.version, state: out.state }, out.before);
      if (!tournamentIsDone(db, tid)) await nudgeNoShows(tid, now);
      try {
        await expireHolds(db, tid, payments, now);
      } catch (e) {
        console.error("expireHolds failed", e);
      }
    }
    // Lapsed holds and offers open spots: tell the next waitlisted teams.
    await sendOffers(db, { mail, sms, push, publicUrl: opts.publicUrl }, undefined, now).catch((e) => console.error("waitlist offers failed", e));
    // Released holds can promote waitlisted teams: tell followers about them.
    if (push && signupsBefore) await push.notifySignups(signupAlerts(signupsBefore, signupSnapshot(db)), now).catch((e) => console.error("signup push failed", e));
  };

  return { app, hub, runTick };
}
