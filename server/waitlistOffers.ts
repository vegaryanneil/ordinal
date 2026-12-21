import type { DB } from "./db";
import { emails, type Mailer } from "./mail";
import type { PushService } from "./push";
import { takeOfferNotices } from "./registration";
import { SmsError, type SmsSender } from "./sms";
import { linkedPlayerId } from "./tournaments";

// Waitlist auto-invites: when a spot opens, the next waitlisted team is offered
// it for a limited time (see promoteWaitlist in registration.ts). This tells
// every member of that team: email always (it's about their registration, like
// a receipt), a text if they turned texts on, and a push to devices where
// they turned on alerts for themself.

/** "24 hours", "1 hour", "45 minutes" */
export function claimWindow(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 90) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const hours = Math.round(mins / 60);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

export interface OfferChannels {
  mail: Mailer | null;
  sms: SmsSender | null;
  push: PushService | null;
  publicUrl?: string;
}

/** Sends any offers nobody has been told about yet. Returns how many teams were told. */
export async function sendOffers(db: DB, ch: OfferChannels, baseUrl: string | undefined, now = Date.now()): Promise<number> {
  const notices = takeOfferNotices(db, now);
  const jobs: Promise<unknown>[] = [];
  for (const n of notices) {
    const path = `/t/${encodeURIComponent(n.tournamentId)}/register`;
    const url = `${ch.publicUrl ?? baseUrl ?? ""}${path}`;
    const window = claimWindow(n.expiresAt - now);
    for (const uid of n.userIds) {
      const u = db.prepare("SELECT id, name, email, phone, phone_verified_at, notify_sms FROM users WHERE id = ?").get(uid) as
        | { id: string; name: string; email: string; phone: string | null; phone_verified_at: number | null; notify_sms: number }
        | undefined;
      if (!u) continue;
      if (ch.mail)
        jobs.push(
          ch.mail
            .send(emails.spotOffer(u.email, { name: u.name, division: n.division, tournament: n.tournament, window, url }))
            .catch((e) => console.error("offer email failed:", e instanceof Error ? e.message : e)),
        );
      if (ch.sms && u.notify_sms && u.phone && u.phone_verified_at != null)
        jobs.push(
          ch.sms
            .send({ to: u.phone, body: `Ordinal: a spot opened in ${n.division} at ${n.tournament}. Claim it within ${window} or it goes to the next team: ${url}` })
            .catch((e) => {
              if (e instanceof SmsError && e.optedOut) db.prepare("UPDATE users SET notify_sms = 0 WHERE id = ?").run(u.id); // replied STOP
              console.error("offer text failed:", e instanceof Error ? e.message : e);
            }),
        );
      const playerId = ch.push ? linkedPlayerId(db, n.tournamentId, u.id) : null;
      if (ch.push && playerId)
        jobs.push(
          ch.push
            .notifyPlayer(n.tournamentId, playerId, { title: n.tournament, body: `A spot opened in ${n.division}. Claim it within ${window}.`, url: path, tag: `${n.tournamentId}:offer-${n.entryId}` }, now)
            .catch((e) => console.error("offer push failed", e)),
        );
    }
  }
  await Promise.all(jobs);
  return notices.length;
}
