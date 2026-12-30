import { accountDisconnected, accountUpdated } from "./payouts";
import express, { type Express, type Request, type Response } from "express";
import type { PublicUser } from "../src/shared/api";
import type { DB } from "./db";
import type { Hub } from "./app";
import type { PushService } from "./push";
import type { SmsSender } from "./sms";
import { sendOffers } from "./waitlistOffers";
import { dashboard, paymentsCsv, registrationsCsv } from "./dashboard";
import { emails, sendQuietly, type Mailer } from "./mail";
import { StripeProvider, type PaymentProvider } from "./payments";
import * as reg from "./registration";
import { AttemptLimiter } from "./auth";
import { leagueOfOrder, orderReturnPath } from "./leagueOrders";
import { announceRegistration } from "./discovery";
import type { Permission } from "../src/shared/permissions";
import { audit, HttpError, requirePerm } from "./tournaments";

type Req = Request & { user?: PublicUser | null };
const tidOf = (req: Request) => String(req.params.tid);
const idOf = (req: Request, k = "id") => String(req.params[k]);

/** Wraps a handler so thrown HttpErrors become JSON responses. */
const handle =
  (fn: (req: Req, res: Response) => unknown | Promise<unknown>) =>
  async (req: Req, res: Response) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json({ ok: true, ...(out as object) });
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      res.status(e instanceof HttpError ? e.status : 500).json({ ok: false, error: e instanceof HttpError ? e.message : "Something went wrong." });
    }
  };

function needUser(req: Req): PublicUser {
  if (!req.user) throw new HttpError(401, "Sign in first.");
  return req.user;
}
function needPerm(db: DB, req: Req, perm: Permission): PublicUser {
  const u = needUser(req);
  requirePerm(db, tidOf(req), u.id, perm);
  return u;
}

/** Emails the receipt for an order that has just been paid. */
export function sendReceipt(db: DB, mail: Mailer | null | undefined, orderId: string, baseUrl: string | undefined) {
  if (!mail) return;
  const r = reg.receiptData(db, orderId);
  if (!r) return;
  const url = `${baseUrl ?? ""}${orderReturnPath(r.tournamentId)}`;
  sendQuietly(mail, emails.receipt(r.to, { ...r, url, button: leagueOfOrder(r.tournamentId) !== null ? "Open the league" : undefined }));
}

/** Stripe's webhook needs the raw body for signature checks, so mount it before express.json(). */
export function mountStripeWebhook(app: Express, db: DB, provider: PaymentProvider | null, opts: { mail?: Mailer | null; publicUrl?: string } = {}) {
  app.post("/api/payments/stripe/webhook", express.raw({ type: "application/json", limit: "1mb" }), async (req, res) => {
    if (!(provider instanceof StripeProvider)) return res.status(404).json({ ok: false, error: "Not found." });
    let event;
    try {
      event = provider.verifyWebhook(req.body as Buffer, req.headers["stripe-signature"] as string | undefined);
    } catch {
      return res.status(400).json({ ok: false, error: "Bad signature." });
    }
    // Clubs hold full Stripe accounts and can make checkouts of their own, so an event only
    // counts for an order if it came from the account that order was sent to.
    const orderFor = (orderId: string | undefined) => {
      const o = orderId ? reg.getOrder(db, orderId) : undefined;
      if (!o) return null;
      if (o.provider === "stripe" && o.destination_account && o.destination_account === event.account) return o;
      console.error(`Stripe event ${event.id} from ${event.account ?? "the platform"} names order ${o.id}, which isn't on that account. Ignored.`);
      return null;
    };
    try {
      if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
        const s = event.data.object;
        const order = orderFor(s.metadata?.orderId);
        if (order && s.payment_status === "paid" && s.amount_total !== order.amount_cents)
          console.error(`Stripe event ${event.id}: order ${order.id} is for ${order.amount_cents} cents but ${s.amount_total} was paid. Ignored.`);
        else if (order && s.payment_status === "paid") {
          const pi = typeof s.payment_intent === "string" ? s.payment_intent : (s.payment_intent?.id ?? null);
          if (await reg.markOrderPaid(db, order.id, pi, provider)) sendReceipt(db, opts.mail, order.id, opts.publicUrl ?? `https://${req.headers.host}`);
        }
      } else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
        const order = orderFor(event.data.object.metadata?.orderId);
        if (order) reg.cancelOrder(db, order.id);
      } else if (event.type === "account.application.deauthorized") {
        if (event.account) accountDisconnected(db, event.account);
      } else if (event.type === "account.updated") {
        // A club's Stripe account finished (or lost) the ability to take payments.
        const a = event.data.object;
        accountUpdated(db, a.id, { chargesEnabled: !!a.charges_enabled, payoutsEnabled: !!a.payouts_enabled, detailsSubmitted: !!a.details_submitted });
      }
      res.json({ received: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ ok: false }); // Stripe retries
    }
  });
}

export function mountRegistration(
  app: Express,
  db: DB,
  hub: Hub,
  provider: PaymentProvider | null,
  opts: { publicUrl?: string; push?: PushService | null; mail?: Mailer | null; sms?: SmsSender | null; platformFeeCents?: number; partnerEmailsPerUser?: number },
) {
  // Invite emails go to any address a player types, from our sending domain: cap them so
  // nobody can use the site to send spam.
  const inviteEmailLimiter = new AttemptLimiter(opts.partnerEmailsPerUser ?? 20, 60 * 60_000);
  const checkInviteQuota = (user: PublicUser, email: unknown) => {
    if (opts.mail && typeof email === "string" && email.trim() && !inviteEmailLimiter.allow(user.id))
      throw new HttpError(429, "You've sent a lot of invites in the last hour. Try again later, or copy the invite link instead.");
  };
  const base = (req: Request) => opts.publicUrl ?? `${req.protocol}://${req.headers.host}`;
  const mail = opts.mail ?? null;
  /** Emails the partner their invite link, when the captain gave an address. */
  const emailInvite = (req: Request, email: unknown, inviteUrl: string | null) => {
    if (!mail || !inviteUrl || typeof email !== "string" || !email.trim()) return;
    const info = reg.inviteInfo(db, inviteUrl.split("/").pop());
    const currency = reg.getSettings(db, info.tournamentId).currency;
    sendQuietly(
      mail,
      emails.invite(email.trim().toLowerCase(), {
        captain: info.captain ?? "Your partner",
        division: info.division,
        tournament: info.tournamentName ?? "a tournament",
        feeCents: info.feeCents,
        currency,
        url: `${base(req)}${inviteUrl}`,
      }),
    );
  };
  const R = "/api/tournaments/:tid/registration";
  /**
   * Signing up for an event (or joining a partner's team) needs a confirmed email,
   * so receipts, invites and waitlist offers reach a real inbox. Only when this
   * server can send email; otherwise nobody could ever confirm.
   */
  const needVerified = (req: Request) => {
    const u = needUser(req);
    if (mail && !u.emailVerified) throw new HttpError(403, "Confirm your email address before you sign up. Check your inbox for the link, or send a new one.");
    return u;
  };

  // After every registration change:
  // - sign-up alerts: compare active entries before and after (register, partner
  //   accepts an invite, waitlist promotion) and tell followers;
  // - waitlist offers: a withdrawal or a bigger team limit can open a spot, and the
  //   next waitlisted team is told it has a limited time to claim it.
  const push = opts.push ?? null;
  app.use([R, "/api/invites"], (req, res, next) => {
    if (req.method === "GET") return next();
    const before = push ? reg.signupSnapshot(db) : null;
    res.on("finish", () => {
      if (res.statusCode >= 400) return;
      if (push && before) push.notifySignups(reg.signupAlerts(before, reg.signupSnapshot(db))).catch((e) => console.error("signup push failed", e));
      sendOffers(db, { mail, sms: opts.sms ?? null, push, publicUrl: opts.publicUrl }, base(req)).catch((e) => console.error("waitlist offers failed", e));
    });
    next();
  });

  // ---- Everyone ----
  app.get(R, handle((req) => reg.overview(db, tidOf(req), provider, opts.platformFeeCents)));

  app.get(`${R}/mine`, handle((req) => reg.mine(db, tidOf(req), needUser(req), provider, opts.platformFeeCents)));

  app.post(
    `${R}/register`,
    handle((req) => {
      checkInviteQuota(needVerified(req), req.body?.partnerEmail);
      const out = reg.register(db, tidOf(req), needVerified(req), req.body ?? {});
      emailInvite(req, req.body?.partnerEmail, out.inviteUrl);
      return { ...out, invitedByEmail: !!mail && !!out.inviteUrl };
    }),
  );

  app.post(
    `${R}/entries/:id/partner`,
    handle((req) => {
      checkInviteQuota(needUser(req), req.body?.email);
      const out = reg.invitePartner(db, tidOf(req), needUser(req), idOf(req), req.body?.email);
      emailInvite(req, req.body?.email, out.inviteUrl);
      return { ...out, invitedByEmail: !!mail && typeof req.body?.email === "string" && !!req.body.email.trim() };
    }),
  );

  app.post(
    `${R}/entries/:id/withdraw`,
    handle((req) => reg.withdraw(db, tidOf(req), needUser(req), idOf(req), { byDirector: false }, provider)),
  );

  // Waitlist offers: claim the open spot, or pass so the next team gets it.
  app.post(`${R}/entries/:id/claim`, handle((req) => reg.claimOffer(db, tidOf(req), needUser(req), idOf(req))));
  app.post(`${R}/entries/:id/decline`, handle((req) => reg.declineOffer(db, tidOf(req), needUser(req), idOf(req), provider)));

  app.post(
    `${R}/checkout`,
    handle((req) => reg.checkout(db, tidOf(req), needUser(req), provider, base(req), Date.now(), opts.platformFeeCents ?? 0)),
  );

  // ---- Partner invites (token in the link is the only proof) ----
  app.get("/api/invites/:token", handle((req) => ({ invite: reg.inviteInfo(db, idOf(req, "token"), provider, opts.platformFeeCents) })));
  app.post(
    "/api/invites/:token",
    handle((req) => {
      if (req.body?.action === "decline") return reg.declineInvite(db, idOf(req, "token"));
      return reg.acceptInvite(db, needVerified(req), idOf(req, "token"), req.body?.phone);
    }),
  );

  // ---- Test payment page (development only) ----
  const testOrder = (req: Req) => {
    if (provider?.name !== "test") throw new HttpError(404, "Not found.");
    const u = needUser(req);
    const o = reg.getOrder(db, idOf(req));
    if (!o || o.user_id !== u.id) throw new HttpError(404, "Order not found.");
    return o;
  };
  app.get(
    "/api/payments/test/:id",
    handle((req) => {
      const o = testOrder(req);
      const items = db.prepare("SELECT description, amount_cents AS amountCents FROM order_items WHERE order_id = ?").all(o.id);
      return { order: { id: o.id, status: o.status, amountCents: o.amount_cents, currency: o.currency, tournamentId: o.tournament_id, returnTo: orderReturnPath(o.tournament_id), items } };
    }),
  );
  app.post(
    "/api/payments/test/:id",
    handle(async (req) => {
      const o = testOrder(req);
      if (o.status !== "pending") throw new HttpError(400, `This order is already ${o.status}.`);
      if (req.body?.action === "cancel") reg.cancelOrder(db, o.id);
      else if (await reg.markOrderPaid(db, o.id, `test_pay_${o.id}`, provider)) sendReceipt(db, mail, o.id, base(req));
      return { tournamentId: o.tournament_id };
    }),
  );

  // ---- Directors ----
  app.get(`${R}/admin`, handle((req) => (needPerm(db, req, "registration.desk"), reg.adminView(db, tidOf(req), provider))));

  // Director dashboard and CSV exports.
  app.get(`${R}/dashboard`, handle((req) => (needPerm(db, req, "registration.desk"), { dashboard: dashboard(db, tidOf(req), provider) })));
  app.get(
    `${R}/export/:kind`,
    handle((req, res) => {
      needPerm(db, req, "registration.desk");
      const tid = tidOf(req);
      const kind = String(req.params.kind);
      const csv = kind === "registrations.csv" ? registrationsCsv(db, tid, provider) : kind === "payments.csv" ? paymentsCsv(db, tid) : null;
      if (csv === null) throw new HttpError(404, "Unknown export.");
      const name = `${tid.replace(/[^\w-]/g, "")}-${kind}`;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
      res.setHeader("Cache-Control", "no-store");
      res.send(csv);
    }),
  );

  app.put(
    `${R}/settings`,
    handle((req) => {
      needPerm(db, req, "registration.setup");
      const settings = reg.updateSettings(db, tidOf(req), req.body ?? {});
      // Opening registration for a club's tournament tells the club's followers (once per tournament).
      if (settings.open) announceRegistration(db, mail, base(req), tidOf(req));
      return { settings };
    }),
  );

  app.post(`${R}/divisions`, handle((req) => (needPerm(db, req, "registration.setup"), { id: reg.createDivision(db, tidOf(req), req.body) })));
  app.post(`${R}/divisions/standard`, handle((req) => (needPerm(db, req, "registration.setup"), { added: reg.addStandardDivisions(db, tidOf(req), req.body?.keys) })));
  app.post(`${R}/divisions/remove`, handle((req) => (needPerm(db, req, "registration.setup"), reg.removeDivisions(db, tidOf(req), req.body?.ids))));

  app.post(
    `${R}/start-times`,
    handle((req) => {
      const u = needPerm(db, req, "brackets.create");
      if (Array.isArray(req.body?.divisionIds) && req.body.divisionIds.length) needPerm(db, req, "registration.setup");
      const tid = tidOf(req);
      const out = reg.setStartTimes(db, tid, req.body ?? {});
      audit(db, tid, u.id, { type: "setStartTimes", divisionIds: req.body.divisionIds, eventIds: req.body.eventIds, callFrom: req.body.callFrom }, null);
      if (out) hub.broadcast({ type: "state", tournamentId: tid, version: out.version, state: out.state }, out.before);
      return {};
    }),
  );

  app.patch(`${R}/divisions/:id`, handle((req) => (needPerm(db, req, "registration.setup"), reg.updateDivision(db, tidOf(req), idOf(req), req.body ?? {}))));

  app.delete(`${R}/divisions/:id`, handle((req) => (needPerm(db, req, "registration.setup"), reg.deleteDivision(db, tidOf(req), idOf(req)))));

  app.put(`${R}/divisions/:id/seeds`, handle((req) => (needPerm(db, req, "registration.desk"), reg.setSeeds(db, tidOf(req), idOf(req), req.body?.entryIds))));
  app.post(`${R}/divisions/:id/seeds/auto`, handle((req) => (needPerm(db, req, "registration.desk"), reg.autoSeed(db, tidOf(req), idOf(req), req.body?.source))));

  app.post(
    `${R}/divisions/:id/draw`,
    handle((req) => {
      const u = needPerm(db, req, "registration.desk");
      const tid = tidOf(req);
      const out = reg.drawDivision(db, tid, idOf(req));
      audit(db, tid, u.id, { type: "drawDivision", divisionId: idOf(req) }, null);
      hub.broadcast({ type: "state", tournamentId: tid, version: out.version, state: out.state }, out.before);
      return { eventId: out.eventId, teams: out.teams };
    }),
  );

  app.post(
    `${R}/entries/:id/admin`,
    handle(async (req) => {
      const b = req.body ?? {};
      const u = needPerm(db, req, b.action === "withdraw" ? "registration.refund" : "registration.desk");
      const tid = tidOf(req);
      audit(db, tid, u.id, { type: "registrationAdmin", entryId: idOf(req), ...b }, null);
      switch (b.action) {
        case "markPaid":
          sendReceipt(db, mail, await reg.recordManualPayment(db, tid, String(b.memberId ?? "")), base(req));
          return {};
        case "withdraw":
          return reg.withdraw(db, tid, u, idOf(req), { byDirector: true, refund: b.refund !== false }, provider);
        case "promote":
          reg.promoteEntry(db, tid, idOf(req));
          return {};
        case "extendHold":
          reg.extendHold(db, tid, idOf(req));
          return {};
        default:
          throw new HttpError(400, "Unknown action.");
      }
    }),
  );
}
