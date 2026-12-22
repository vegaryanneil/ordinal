# Ordinal – tournament brackets, registration and live scores

A working prototype of a tournament app with round robin, single elimination,
double elimination and chained formats (pools → playoff), score entry with
opponent confirmation, automatic bracket advancement, and a court dispatcher.

```bash
npm install
npm run dev      # web app on http://localhost:5173, API on :8787 (proxied under /api)
npm test         # engine + API tests
npm run build && npm start   # production: one server on $PORT serving the app and the API
```

Requires Node 22.13 or later; Node 24 is recommended. It uses Node's built-in SQLite. The database
file is `data/courtside.db`, which is created automatically. On first start the server seeds
the demo tournament and three demo accounts (a director and two players). Their
logins are in `server/seed.ts`. Set `SEED_DEMO=0` to skip seeding.

**Accounts and roles**
- **The app needs an account or a guest session.** Signed-out visitors see the landing page and are sent to sign in; "Continue as a guest" there starts a read-only guest session (a `cs_guest` cookie, 30 days). The server enforces this: without either, the API answers 401 and live updates are refused. Open without either: sign in/up, password reset, email confirmation, partner and club invite links, `/api/me` and the landing page's teaser (`/api/landing`).
- **Guests** can view brackets and follow players, whole teams and brackets (see Following below), but need an account to register or run a tournament.
- **Players** create an account and enter the *claim code* the director gives
  them (Director page → Players and claim codes). That links the account to
  their player profile, so they can enter and confirm scores for their own matches.
- **Directors** can do everything: correct any score, assign courts, change
  settings, create and delete brackets.
- The server checks every permission. The UI only hides buttons.

## Tournaments

The home page lists every tournament on the server, yours first. Owners and Tournament Directors can create one (**New tournament**) and lead it; up to 10 per account. Each tournament lives under `/t/<id>/…` with its own brackets, courts, registration, follows and push alerts.

Directors open **Director → Tournament settings** to change the name, venue, dates and number of courts (a court with a match on it can't be removed), add co-directors by the email of their Courtside account, or delete the tournament (type its name to confirm; refused once anyone has paid online, and for the demo). **Reset demo** only exists in the demo. Old links from before (`/events/…`, `/following`, `/register`…) redirect into the demo tournament.

## Roles

| | Owner | Tournament Director | Co-Tournament Director | Player |
|---|---|---|---|---|
| Scope | Whole site | Tournaments they create or are given | Tournaments they're given | Their own matches |
| Enter / confirm own scores | ✓ | ✓ | ✓ | ✓ |
| Correct any score, courts, add brackets, start times, check-in, desk payments, draw brackets, claim codes | ✓ | ✓ | ✓ | |
| Delete brackets, edit name/venue/dates/courts, registration setup and fees, refunds, delete the tournament | ✓ | ✓ | | |
| Add / remove Co-Tournament Directors | ✓ | ✓ | | |
| Add / remove Tournament Directors | ✓ | | | |
| Create tournaments | ✓ | ✓ | | |
| Users & roles page (set anyone's site role) | ✓ | | | |

The whole table lives in `src/shared/permissions.ts`; the server enforces it, and the app only hides what a role can't use. Owners set site roles on **Users & roles** (`/admin`); tournament staff are assigned in each tournament's **Director › Tournament settings**. Players link their account with a claim code from the director.

Owners: accounts whose email is in `OWNER_EMAILS` (comma-separated) become owners on start and at sign-up. The demo also seeds `owner@courtside.test` and `cohost@courtside.test` (co-director of the demo); local passwords are in `server/seed.ts`, and on a public server they're random and printed to the log once.

## Registration and payments

Players sign up for divisions on the **Register** tab. Directors manage
divisions, fees and payments at **Director → Registration & payments**.

- **Fees.** Every player pays a tournament entry fee once, plus the fee for each division
  they enter. In doubles each player pays their own share.
- **Partners.** The player who registers gets a one-time invite link to send
  to their partner. The partner signs in, accepts and pays their share. A player without a
  partner can choose to appear on the "Looking for a partner" list.
  Invites are accepted only by link, never by matching an email address,
  because email addresses aren't verified.
- **Spots and waitlist.** A new team holds a spot for N hours (default 48). It
  is *confirmed* once both players have joined and paid. If the hold expires first, the
  spot is released, anything paid is refunded, and the next team on the
  waitlist moves up. Waitlisted teams pay nothing until they get a spot.
- **Refunds.** Withdrawing before the refund deadline (or before the draw, if
  the director sets no deadline) refunds that entry's fees. The entry fee is refunded too once the
  player has no other entries. Directors can withdraw a team with or without a refund.
  A payment that arrives twice, or after the entry was withdrawn, is refunded automatically.
- **Desk payments.** "Mark paid at desk" records cash or card payments taken
  in person.
- **Draw.** "Draw bracket" turns the division's confirmed teams, in the seed
  order shown, into a bracket. Players' accounts are linked to their player
  profiles, so they can enter scores right away without claim codes.

**Payment providers** (`server/payments.ts`):

| Setup | Behaviour |
|---|---|
| Nothing set (development) | **Test mode.** "Pay" opens a page in this app that marks the order paid. No card is involved and no money moves. |
| `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` | **Stripe Checkout.** Stripe hosts the card form, so card details never reach this server. An order is marked paid only by Stripe's signed webhook (`POST /api/payments/stripe/webhook`), never by the browser redirect. Use `sk_test_…` keys while testing. |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Required with the Stripe key. Players pay on the club's own Stripe account (Connect direct charges), so payment events reach a second webhook endpoint with the same address, set to **Events from: Connected accounts**. Send it `checkout.session.*`, `account.updated` and `account.application.deauthorized`. |
| `PLATFORM_FEE_CENTS` | Ordinal's service fee, added when a player pays online, once per tournament or league season (default 500). |
| Production with no Stripe key | Online payment is off. Players are told to pay at check-in. Test mode can't run in production. |

The server refuses to start with a live key (`sk_live_…`) unless
`ALLOW_LIVE_PAYMENTS=1` is set, so a development machine can't take real
money by accident. Set `PUBLIC_URL` in production so Stripe redirects back to
the right host. To test webhooks locally, run `stripe listen --forward-to
localhost:8787/api/payments/stripe/webhook` and use the secret it prints.

The demo seed adds three Sunday divisions with a few registered teams. The
demo player accounts aren't registered, so you can try the whole flow:
register, invite, pay in test mode, accept as the partner, then draw as the
director.

**Seeding.** Directors can auto-seed a division by team DUPR, team ORS, or the
higher of each player's two (Director → Registration). Teams with an unrated
player or no partner go last; ▲▼ adjusts the order before the draw.

**Moneyball divisions.** Any division can pay prize money: a share of its
division fees (not the tournament entry fee) builds a pool, split between up
to three places. Players see the pool on the sign-up card. Drawing the bracket
locks the pool onto it, and each medal shows the team's winnings. Ordinal
doesn't pay winners; the director does.

## Leagues

Weekly league nights live at `/leagues`. An organizer (the club's admins and
directors, or a site-wide Tournament Director) sets up a season: day and time,
first night, number of weeks, courts, rounds per night and the player limit.
Players join from the league page, or the organizer adds them by account email.

Each night the organizer checks in who showed up and Ordinal builds
rotating-partner doubles rounds: new partners and opponents as much as
possible, with sit-outs shared fairly when there are more players than court
spots. Players in a game, or the organizer, enter its score. Standings rank
players by games won, then point difference, then points scored. Once a night
is finished only organizers can fix its scores. Leagues are free for now (no
league fees).

## Deploying (Fly.io test server)

The test server is `fly.toml` + `Dockerfile`: one always-on machine in `iad`
with the SQLite database on a 1 GB encrypted volume (`/data`, daily snapshots).
It must stay a **single machine**, because the database, live-update hub and
background tick all run in one process.

```bash
fly deploy --remote-only --ha=false     # redeploy after changes
fly logs                                # server log
fly ssh console                         # shell on the machine
```

- **Test payments** are on (`ALLOW_TEST_PAYMENTS=1`): checkout is fake and no money moves.
  For real payments, remove that line and set Stripe secrets with `fly secrets set`.
- **Demo logins:** the first start printed random passwords for the demo director and players
  ("Demo logins (shown once)" in `fly logs`). To choose them yourself, set
  `DEMO_DIRECTOR_PASSWORD` / `DEMO_PLAYER_PASSWORD` with `fly secrets set`. That only applies to a fresh database.
- **Reset the demo:** sign in as the director and use "Reset demo" on the Director page.
- **Remove everything:** `fly apps destroy <app-name>` deletes the app and its volume.

## Load testing

`npm run loadtest` builds a throwaway database with 400 finished and 60 live
tournaments, starts the server in its own process (heap capped at 256 MB, like
the 512 MB machine), and runs 3,000 phones watching live, 300 people browsing
and directors entering 30 scores a second for a minute. It prints latency per
endpoint, how long scores take to reach spectators, event-loop delay, memory
and live-update bandwidth. Sizes are flags (`--live 20 --history 50
--spectators 500 --browsers 100 --scores 10 --seconds 20`);
`LOADTEST_PROF=<dir>` saves a CPU profile of the server. Run it locally, never
against the live site.

The live server stays on a 512 MB machine: `fly.toml` caps the JavaScript heap
at 256 MB plus 48 MB for short-lived objects (`NODE_OPTIONS`) and adds 512 MB of swap as a safety net. If you
move to a bigger machine, raise the heap cap with it (about half the memory).

What keeps it fast at that size:

- Tournaments being played stay parsed in memory (bounded by count and size),
  checked against the stored version on every read; reads of other tournaments
  send the stored JSON as-is.
- The tournament list and Find events reuse each tournament's card details
  until its version changes, and look up the rest in a few queries per request.
  Team names load when someone opens a card's bracket list
  (`GET /api/tournaments/:tid/signups`), not with the list.
- Live updates are serialized and gzipped once per change, not per watcher, and
  phones that can't keep up are skipped until the next change.
- Ratings are recalculated in slices between requests, reuse the matches of
  tournaments that haven't changed, write only the rows that changed, and back
  off when the server is busy.
- The 15-second background step skips tournaments with nothing left to play.

## How it's built

```
src/engine/          Pure TypeScript, no UI. This is the part to keep for production.
  types.ts           Data model
  formats.ts         Generates matches for RR / SE / DE / pools→SE / pools→DE
  resolve.ts         Derives who is in every match from recorded results; standings + tiebreakers
  actions.ts         Submit / confirm / dispute / clear scores, court assignment
  alerts.ts          What changed for someone following players/brackets (used by app and push)
  scheduler.ts       Court dispatcher (conflicts, rest, priority) and wait-time estimates
  scoring.ts         Score validation (win by 2, caps, best of 3)
  engine.test.ts     Tests: DE invariants for 4–16 teams, pool crossover, tiebreaks, corrections, dispatcher
src/shared/api.ts    Request/response types shared by app and server
src/store.tsx        Client state: loads from the API, sends actions, live updates over websocket
src/pages, src/ui    React screens
server/
  index.ts           Starts the HTTP + websocket server and a 15 s tick (auto-confirm, fill courts, expire holds)
  app.ts             Routes: auth, tournament read, actions, claim codes, roster
  registration.ts    Divisions, entries, invites, waitlist and holds, orders, refunds, draw
  registrationRoutes.ts  Registration + payment routes, Stripe webhook
  payments.ts        Payment providers: Stripe Checkout, local test mode
  push.ts            Push notifications for followers: subscriptions, VAPID keys, sending
  tournaments.ts     Permissions, input validation, apply action → settle → save → audit
  auth.ts            scrypt password hashing, session cookies (only a hash of the token is stored)
  db.ts              SQLite schema
  seed.ts            Demo data and demo accounts (local development only)
  server.test.ts     API tests against a real server
  registration.test.ts  Registration, waitlist, refunds, invites, draw, Stripe webhook signatures
```

**One model for every format.** Each match has two slots, and each slot names
where its team comes from: a seeded team, the winner or loser of another
match, a pool finishing position ("Pool B #2"), or a bye. Chaining formats is
just pointing one stage's slots at another stage's results.

**Advancement is derived, not stored.** The resolver works out every match's
teams from the recorded scores. When a score is corrected, everything
downstream re-derives automatically. Any later score that was entered for
teams that no longer occupy that match is flagged as "Needs fixing" for the
director, instead of silently corrupting the bracket.

**Score workflow.** A player's score goes to "Needs confirmation". The other
team confirms or disputes it, and it auto-confirms after N minutes. A
director's entry is final immediately and can correct any match.

**Court dispatcher.** Whenever a court frees up, it calls the best ready
match. Earlier rounds go first, so all events keep moving. It skips any
player who is already on a court in another event or hasn't had their minimum
rest, and shows why each waiting match is held.

**Start times.** A bracket can have a start time. The dispatcher doesn't call
its matches to courts before then, so tomorrow's divisions can be drawn today
without taking courts. Once the time arrives, the 15-second tick releases
them automatically. On the bracket page the director can **Start now**,
**Pause** (no new matches are called; matches already on court stay there), or change the time. A
director can still send any single match to a court by hand. The Courts page lists
brackets that haven't started on one line each, not match by match. A division's start time carries
over to its bracket when it's drawn.

**Following (no account).** Tap ☆ on a player's page, next to a bracket in the list, on a
bracket's page, or next to a team on a bracket's Teams tab. The follow list is saved
in the browser (localStorage), so there's no sign-up. The Following page shows each followed
bracket's matches on court (or its winner) and each followed player's current or last match. Alerts:
- an in-page toast when a followed player or team is called to a court or finishes a match,
  and when a followed bracket starts or crowns a winner;
- **push notifications** ("Alerts → Turn on"), which arrive even when the site is closed.
  The browser asks for permission only when that's tapped.

**How push works (still no account).** The browser creates a push subscription
(a URL at its push service plus encryption keys) and sends it to the server
with this device's follow list. The app re-sends the list whenever it changes.
After every tournament change, the server
works out the same alerts the page would show (`src/engine/alerts.ts`) and sends each subscribed
device the ones that concern it (at most 4 per change) through `web-push`. The service worker
(`public/sw.js`) shows them, or stays quiet if the site is already open in front.
Subscriptions the push service reports as gone are deleted.
- The server only sends to known browser push services (Google, Mozilla, Apple, Microsoft).
  Without that rule, anyone could make it send requests to any address.
- VAPID keys identify the server to push services. Set `VAPID_PUBLIC_KEY`,
  `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` or `https:` contact) in production.
  Generate the keys with `npx web-push generate-vapid-keys`. Without them, keys are generated once and stored in the
  database. `PUSH=0` turns push off.
- Push needs HTTPS in production (localhost is exempt for development).
- iPhone and iPad: Safari only allows web push for sites added to the Home Screen
  (iOS 16.4 or later). The Alerts card explains this on iOS. Browsers that can't do
  push still get alerts while the site is open.

**Share list** creates a link (`/following?p=…&e=…`) that opens the same list on
another phone, or for family watching from home. The person opening it confirms before anything is added.

**Navigation.** Every screen has its own URL, including list filters and the
bracket tab. Back returns to the previous screen at the same scroll position.
Prev/next moves between brackets without adding history entries. Players can
be followed and appear together on one Following page. Tapping any player
name opens all their brackets.

**Storage model.** Each tournament is one JSON document plus a version number.
Every change does load → apply engine action → settle → save as one synchronous step,
checks the version, and adds a row to `audit_log`. Every connected browser then receives
the new state over the websocket. This fits a single server process. When it
outgrows that, move to Postgres with the same shape (jsonb + version column).

**Security notes.**
- Session cookies are HttpOnly and SameSite=Lax, and Secure in production.
- Writes must be JSON, and a cross-site Origin is rejected.
- Sign-in attempts are rate-limited.
- Claim codes are never included in the public tournament data.
- Production dependencies have no known vulnerabilities (`npm audit --omit=dev`).
  The dev-only tools (Vite 5, Vitest 2) still have advisories and should be
  upgraded before this goes beyond local development.

## Not built yet

- Password reset and email verification
- Emails (invite links and receipts are shown in the app, not emailed)
- Court blocks per event (e.g. "Mixed uses courts 1–4"); start times gate *when*, not *where*
- Partial refunds, discount codes, and skill or age eligibility checks for divisions
- SMS or email notifications
- Quiet hours or per-follow alert settings (e.g. results only, not court calls)
- DUPR integration
- Drag-and-drop court board
- Manual seeding and editing pools
- Printing or exporting brackets
- Deployment config
