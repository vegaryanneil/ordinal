import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import { createApp } from "./app";
import { mountSeo } from "./seo";
import { openDb } from "./db";
import { domainTakesMail } from "./emailDomain";
import { mailerFromEnv } from "./mail";
import { smsFromEnv } from "./sms";
import { platformFeeFromEnv, providerFromEnv } from "./payments";
import { PushService, vapidKeys, WebPushSender } from "./push";
import { removeSamples, seedAddresses, seedBorders, seedDemo, seedDemoClub, seedDemoStaff, seedRegistration, seedSamples } from "./seed";

const PROD = process.env.NODE_ENV === "production";
// In development the web app (Vite) owns PORT and proxies /api to API_PORT.
const PORT = Number(process.env.API_PORT ?? (PROD ? process.env.PORT : undefined) ?? 8787);
const DB_PATH = process.env.DB_PATH ?? resolve("data/courtside.db");

const db = openDb(DB_PATH);
if (process.env.SEED_DEMO !== "0") {
  if (await seedDemo(db)) console.log("Seeded demo tournament and accounts (see server/seed.ts).");
  if (await seedRegistration(db)) console.log("Seeded demo registration.");
  await seedDemoStaff(db);
  if (process.env.SEED_SAMPLES !== "0") {
    const added = await seedSamples(db);
    if (added.length) console.log(`Seeded sample tournaments: ${added.join(", ")}`);
    if (seedDemoClub(db)) console.log("Seeded demo club: Lakeside Pickleball Club.");
    // Test players for looking at the borders: never on a public server.
    if (!PROD && (await seedBorders(db))) console.log("Seeded border showcase: 24 test players (search Find players for a border's name).");
  }
  if (await seedAddresses(db)) console.log("Added addresses to the demo and sample tournaments.");
}
if (process.env.SEED_SAMPLES === "0") {
  // A public server: no made-up tournaments next to real ones. REMOVE_SAMPLES=all also removes samples real accounts signed up for.
  const { removed, kept } = await removeSamples(db, { evenWithRealUsers: process.env.REMOVE_SAMPLES === "all" });
  if (removed.length) console.log(`Removed sample data: ${removed.join(", ")}`);
  for (const k of kept) console.log(`Kept sample tournament "${k.name}": ${k.realUsers} real account(s) signed up. Set REMOVE_SAMPLES=all to remove it anyway.`);
}

const payments = providerFromEnv();
const platformFeeCents = platformFeeFromEnv();
const feeLabel = `service fee $${(platformFeeCents / 100).toFixed(2)} per player`;
console.log(payments ? `Payments: ${payments.name} (${feeLabel})` : "Payments: off (set STRIPE_SECRET_KEY to take payments online)");

const mail = mailerFromEnv(db);
console.log(mail ? `Email: ${mail.name}${mail.name === "outbox" ? " (not sent; read them at /dev/mail)" : ""}` : "Email: off (set RESEND_API_KEY and MAIL_FROM to send email)");
const sms = smsFromEnv(db);
console.log(sms ? `Texts: ${sms.name}${sms.name === "outbox" ? " (not sent; read them at /dev/mail)" : ""}` : "Texts: off (set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM to send texts)");

// Push service operators may contact this address about misbehaving senders.
const vapidSubject = process.env.VAPID_SUBJECT ?? (process.env.PUBLIC_URL?.startsWith("https://") ? process.env.PUBLIC_URL : "mailto:push@example.com");
if (PROD && !process.env.VAPID_SUBJECT) console.warn("Set VAPID_SUBJECT (mailto: or https: URL) so push services can reach you.");
const push = process.env.PUSH === "0" ? null : new PushService(db, new WebPushSender(vapidKeys(db), vapidSubject));

const { app, hub, runTick } = createApp(db, {
  secureCookies: PROD,
  payments,
  platformFeeCents,
  publicUrl: process.env.PUBLIC_URL,
  redirectHosts: (process.env.REDIRECT_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean),
  push,
  trustProxy: process.env.TRUST_PROXY === "1",
  mail,
  takesMail: PROD ? (d) => domainTakesMail(d) : undefined,
  sms,
  ownerEmails: (process.env.OWNER_EMAILS ?? "").split(",").map((e) => e.trim()).filter(Boolean),
});

// In production the server also serves the built web app.
const dist = resolve("dist");
if (PROD && existsSync(dist)) {
  // index: false so "/" gets the filled-in page from mountSeo, not the bare file.
  app.use(express.static(dist, { index: false }));
  const indexHtml = readFileSync(resolve(dist, "index.html"), "utf8");
  mountSeo(app, { publicUrl: process.env.PUBLIC_URL, indexHtml: () => indexHtml });
}

const server = createServer(app);
hub.attach(server);
setInterval(() => void runTick(), 15_000);

server.listen(PORT, () => console.log(`Ordinal on port ${PORT}${process.env.PUBLIC_URL ? ` (${process.env.PUBLIC_URL})` : ""}`));
