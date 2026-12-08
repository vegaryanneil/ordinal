import { createRequire } from "node:module";
import type WebPush from "web-push";
// CommonJS package: load it with require so dev server, tests and production all resolve it the same way.
const webpush = createRequire(import.meta.url)("web-push") as typeof WebPush;
import { followAlerts, type FollowAlert } from "../src/engine/alerts";
import type { TournamentState } from "../src/engine/types";
import type { DB } from "./db";
import type { SignupAlert } from "./registration";
import { HttpError } from "./tournaments";

// Web Push for followers, no account needed.
//
// The browser creates a push subscription (an endpoint URL at its push
// service plus encryption keys) and sends it here with that device's follow
// list. After every tournament change the server works out the same alerts
// the page would show (engine/alerts.ts) and sends them through the push
// service, so they arrive even when the site is closed.
//
// The server only ever sends to known browser push services. Without that
// check, anyone could register any URL and make this server send requests to it.

const PUSH_HOSTS = [
  "fcm.googleapis.com", // Chrome, Edge (Chromium), Android
  "updates.push.services.mozilla.com", // Firefox
  "push.services.mozilla.com",
  "web.push.apple.com", // Safari (macOS, iOS 16.4+ home-screen apps)
  "notify.windows.com", // legacy Edge: *.notify.windows.com
];

export function isAllowedPushEndpoint(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 1000) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.port || u.username || u.password) return false;
    return PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/** Delivers one push. "gone" means the browser unsubscribed: forget it. */
export interface PushSender {
  publicKey: string;
  send(target: PushTarget, payload: PushPayload): Promise<"ok" | "gone" | "error">;
}

/** VAPID keys identify this server to push services. Env vars win; otherwise generated once and kept in the database. */
export function vapidKeys(db: DB, env: NodeJS.ProcessEnv = process.env): { publicKey: string; privateKey: string } {
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  const row = db.prepare("SELECT value FROM app_kv WHERE key = 'vapid'").get() as { value: string } | undefined;
  if (row) return JSON.parse(row.value);
  const keys = webpush.generateVAPIDKeys();
  db.prepare("INSERT INTO app_kv (key, value) VALUES ('vapid', ?)").run(JSON.stringify(keys));
  return keys;
}

export class WebPushSender implements PushSender {
  readonly publicKey: string;
  private details: { subject: string; publicKey: string; privateKey: string };
  constructor(keys: { publicKey: string; privateKey: string }, subject: string) {
    this.publicKey = keys.publicKey;
    this.details = { subject, ...keys };
  }
  async send(target: PushTarget, payload: PushPayload) {
    try {
      await webpush.sendNotification(target, JSON.stringify(payload), {
        vapidDetails: this.details,
        TTL: 15 * 60, // stale "you're up" alerts are useless after a while
        urgency: "high",
        topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32), // newer alert with same topic replaces an undelivered one
        timeout: 10_000,
      });
      return "ok" as const;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) return "gone" as const;
      console.error("push failed", code ?? (e as Error).message);
      return "error" as const;
    }
  }
}

const idList = (v: unknown, max: number): string[] => {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === "string" && /^[\w-]{1,80}$/.test(x)))].slice(0, max);
};
const b64url = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && /^[A-Za-z0-9_-]+=*$/.test(v);

interface SubRow {
  endpoint: string;
  p256dh: string;
  auth: string;
  players_json: string;
  events_json: string;
  me_player_id: string | null;
  signup_alerts: number;
}

/** At most this many pushes per subscription per change, so a big update doesn't flood a phone. */
const MAX_PER_CHANGE = 4;

export class PushService {
  constructor(
    private db: DB,
    readonly sender: PushSender,
  ) {}

  /** Adds or updates a device's subscription and follow list. */
  subscribe(input: unknown, mePlayerId: string | null, now = Date.now()) {
    const i = (input ?? {}) as Record<string, unknown>;
    const sub = (i.subscription ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    if (!isAllowedPushEndpoint(sub.endpoint)) throw new HttpError(400, "That push service isn't supported.");
    if (!b64url(sub.keys?.p256dh, 200) || !b64url(sub.keys?.auth, 100)) throw new HttpError(400, "Invalid push subscription.");
    if (typeof i.tournamentId !== "string" || !/^[\w-]{1,80}$/.test(i.tournamentId)) throw new HttpError(400, "Invalid tournament.");
    const players = idList(i.players, 200);
    const events = idList(i.events, 100);
    const signupAlerts = i.signupAlerts === true ? 1 : 0; // opt-in: off unless the device asked
    if (!players.length && !events.length && !mePlayerId) {
      // Nothing to alert about in this tournament: don't keep a row for it.
      this.db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND tournament_id = ?").run(sub.endpoint, i.tournamentId);
      return { players: 0, events: 0 };
    }
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (endpoint, p256dh, auth, tournament_id, players_json, events_json, me_player_id, signup_alerts, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (endpoint, tournament_id) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
           players_json = excluded.players_json, events_json = excluded.events_json, me_player_id = excluded.me_player_id,
           signup_alerts = excluded.signup_alerts, updated_at = excluded.updated_at`,
      )
      .run(sub.endpoint, sub.keys!.p256dh as string, sub.keys!.auth as string, i.tournamentId, JSON.stringify(players), JSON.stringify(events), mePlayerId, signupAlerts, now, now);
    return { players: players.length, events: events.length };
  }

  /** Removes a device's subscription for every tournament (the browser unsubscribed). */
  unsubscribe(endpoint: unknown) {
    if (typeof endpoint === "string") this.db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
  }

  /** Called after every tournament change. Sends alerts to subscribed followers. */
  async notify(tournamentId: string, before: TournamentState, after: TournamentState, now = Date.now()): Promise<number> {
    const subs = this.db.prepare("SELECT * FROM push_subscriptions WHERE tournament_id = ?").all(tournamentId) as unknown as SubRow[];
    let sent = 0;
    await Promise.all(
      subs.map(async (sub) => {
        const alerts: FollowAlert[] = followAlerts(before, after, {
          players: JSON.parse(sub.players_json),
          events: JSON.parse(sub.events_json),
          me: sub.me_player_id,
        }).slice(0, MAX_PER_CHANGE);
        for (const a of alerts) {
          const res = await this.sender.send(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            { title: after.name, body: a.text, url: `/t/${encodeURIComponent(tournamentId)}${a.href}`, tag: `${tournamentId}:${a.tag}` },
          );
          if (res === "gone") {
            this.unsubscribe(sub.endpoint);
            return;
          }
          if (res === "ok") {
            sent++;
            this.db.prepare("UPDATE push_subscriptions SET last_sent_at = ? WHERE endpoint = ? AND tournament_id = ?").run(now, sub.endpoint, tournamentId);
          }
        }
      }),
    );
    return sent;
  }

  /** Sends one alert to the devices of a player who turned on alerts for themself in this tournament. */
  async notifyPlayer(tournamentId: string, playerId: string, msg: { title: string; body: string; url: string; tag: string }, now = Date.now()): Promise<number> {
    const subs = this.db.prepare("SELECT * FROM push_subscriptions WHERE tournament_id = ? AND me_player_id = ?").all(tournamentId, playerId) as unknown as SubRow[];
    let sent = 0;
    for (const sub of subs) {
      const res = await this.sender.send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, msg);
      if (res === "gone") this.unsubscribe(sub.endpoint);
      if (res === "ok") {
        sent++;
        this.db.prepare("UPDATE push_subscriptions SET last_sent_at = ? WHERE endpoint = ? AND tournament_id = ?").run(now, sub.endpoint, tournamentId);
      }
    }
    return sent;
  }

  /** Sends sign-up alerts (new teams or players) to devices following those brackets that turned sign-up alerts on. */
  async notifySignups(alerts: SignupAlert[], now = Date.now()): Promise<number> {
    if (!alerts.length) return 0;
    let sent = 0;
    const byTournament = new Map<string, SignupAlert[]>();
    for (const a of alerts) byTournament.set(a.tournamentId, [...(byTournament.get(a.tournamentId) ?? []), a]);
    for (const [tid, list] of byTournament) {
      const row = this.db.prepare("SELECT json_extract(state_json, '$.name') AS name FROM tournaments WHERE id = ?").get(tid) as { name: string } | undefined;
      if (!row) continue;
      const subs = this.db.prepare("SELECT * FROM push_subscriptions WHERE tournament_id = ? AND signup_alerts = 1").all(tid) as unknown as SubRow[];
      await Promise.all(
        subs.map(async (sub) => {
          const followed = new Set(JSON.parse(sub.events_json) as string[]);
          for (const a of list.filter((x) => followed.has(x.followId)).slice(0, MAX_PER_CHANGE)) {
            const res = await this.sender.send(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              { title: row.name, body: a.text, url: `/t/${encodeURIComponent(tid)}/register`, tag: `${tid}:${a.tag}` },
            );
            if (res === "gone") {
              this.unsubscribe(sub.endpoint);
              return;
            }
            if (res === "ok") {
              sent++;
              this.db.prepare("UPDATE push_subscriptions SET last_sent_at = ? WHERE endpoint = ? AND tournament_id = ?").run(now, sub.endpoint, tid);
            }
          }
        }),
      );
    }
    return sent;
  }
}
