import { useTitle } from "../title";
import { useMemo, useState, type ReactNode } from "react";
import { OrsTimingHelp } from "../ui/OrsTimingHelp";
import { SeedingHelp } from "../ui/SeedingHelp";
import { Link as SiteLink } from "react-router-dom";
import { useSession } from "../session";
import { Loading } from "../ui/Loading";
import { LEGAL_PATHS } from "../shared/legal";
import { DEMO_TOURNAMENT_ID, formatMoney, SERVICE_FEE_CENTS } from "../shared/api";

// The director's quick start guide and FAQ (/guide). Only for signed-in people who run
// events: owners, Tournament Directors, anyone with a staff role in a club, and
// anyone on a tournament's staff (see `runsEvents` in /api/me). For everyone else
// it's a missing page. Loaded as its own chunk, so it isn't in the main app bundle.

type Faq = { q: string; a: ReactNode; topic: Topic };
type Topic = "Setting up" | "Registration and payments" | "Brackets and seeding" | "Game day" | "Players and alerts" | "Staff, clubs and leagues";
const TOPICS: Topic[] = ["Setting up", "Registration and payments", "Brackets and seeding", "Game day", "Players and alerts", "Staff, clubs and leagues"];

const FAQS: Faq[] = [
  // ---- Setting up
  {
    topic: "Setting up",
    q: "How many tournaments can I create?",
    a: <p>Up to 10 per account. Delete an old one (Director › Tournament settings) to make room.</p>,
  },
  {
    topic: "Setting up",
    q: "Should I create the tournament under my club or with no club?",
    a: (
      <p>
        Use your club if you have one. Then the club&apos;s members help run it, with the roles they have in the club. The
        event shows the club&apos;s colors, and card payments go to the club&apos;s own Stripe account. With no club, players can&apos;t pay online, so
        you collect fees yourself. Only you and the helpers you add can run it.
      </p>
    ),
  },
  {
    topic: "Setting up",
    q: "I started with the 60 standard divisions. How do I get rid of the ones I won't run?",
    a: (
      <p>
        Director › Registration &amp; payments › Brackets: check the ones you won&apos;t run and choose <strong>Remove brackets</strong>. Check a rating, like 3.0, to pick its whole column. Any with teams signed up stay
        until those teams withdraw. <strong>Add division</strong> creates your own (for example, an open division or a custom skill range), and you can bring the
        standard set back later.
      </p>
    ),
  },
  {
    topic: "Setting up",
    q: "Can I change the dates, venue or number of courts later?",
    a: (
      <p>
        Yes, in Director › Tournament settings. A court with a match on it can&apos;t be removed until that match is off the court. Only Tournament Directors can change
        these, not co-directors.
      </p>
    ),
  },
  {
    topic: "Setting up",
    q: "How do I add a flyer and thank sponsors?",
    a: (
      <p>
        Director › Flyer and sponsors. One flyer (JPEG, PNG, WebP or PDF, up to 5 MB) and up to 30 sponsors with a logo, a link and a short thank-you line. Players
        see them on the tournament&apos;s home and registration pages. For a league, open it and choose Flyer and sponsors; players see them on the league&apos;s page and
        its invite page.
      </p>
    ),
  },
  {
    topic: "Setting up",
    q: "How do I delete a tournament?",
    a: (
      <p>
        Go to Director › Tournament settings › Delete tournament, and type its name to confirm. This erases every bracket, score and sign-up, and you
        can&apos;t undo it. Once anyone has paid online, you can&apos;t delete it, so their payment records stay. Withdraw and refund the teams instead.
      </p>
    ),
  },

  // ---- Registration and payments
  {
    topic: "Registration and payments",
    q: "How do fees work?",
    a: (
      <p>
        Each player pays the tournament entry fee once, plus the fee of every division they enter. In doubles, each partner pays their own share. Set both in Director ›
        Registration &amp; payments.
      </p>
    ),
  },
  {
    topic: "Registration and payments",
    q: "What happens when a team registers?",
    a: (
      <ul>
        <li>The team holds a spot for the hold time you set (48 hours unless you change it).</li>
        <li>The player who registered gets an invite link to send their partner. The partner signs in, accepts and pays their share.</li>
        <li>The team is confirmed once both players have joined and paid.</li>
        <li>If time runs out first, the team loses the spot and gets back anything they paid. Then the next team on the waitlist gets a chance at it.</li>
      </ul>
    ),
  },
  {
    topic: "Registration and payments",
    q: "How does the waitlist work?",
    a: (
      <p>
        When a division is full, new teams join the waitlist and pay nothing yet. When a spot opens, the next team is emailed or texted (if they turned alerts on) and
        gets the <strong>waitlist claim time</strong> to take it before it passes to the team after them.
      </p>
    ),
  },
  {
    topic: "Registration and payments",
    q: "How do refunds work?",
    a: (
      <ul>
        <li>
          Players who withdraw before your <strong>Refunds until</strong> date get that division&apos;s fees back. With no date set, refunds are allowed until the
          bracket is drawn.
        </li>
        <li>The entry fee is refunded too once the player has no other divisions left.</li>
        <li>You can withdraw any team, with or without a refund.</li>
        <li>If a team pays twice, or pays after they dropped out, Ordinal refunds it on its own.</li>
      </ul>
    ),
  },
  {
    topic: "Registration and payments",
    q: "Someone paid cash at the desk. How do I record it?",
    a: (
      <p>
        Find the team in Director › Registration &amp; payments and choose <strong>Mark paid at desk</strong>. The Dashboard keeps desk payments separate from online
        ones, since that money is with you, not in Stripe.
      </p>
    ),
  },
  {
    topic: "Registration and payments",
    q: "Where does online payment money go, and when?",
    a: (
      <p>
        They go straight to your club&apos;s Stripe account, which a club admin sets up on the club page (business details and a bank account). Stripe takes its card
        fee and pays out the rest on its own schedule. Tournaments without a club can&apos;t take online payments. Until the club finishes Stripe setup, players can&apos;t pay
        online and you can still take desk payments. The Dashboard&apos;s <strong>Payouts</strong> section shows what was paid online and at the desk.
      </p>
    ),
  },
  {
    topic: "Registration and payments",
    q: "Can I limit a division by age or rating?",
    a: (
      <p>
        Yes. Each division has optional eligibility limits (age and skill rating) and a choice to let unrated players in. New limits apply to new sign-ups; teams
        already in stay and anyone outside the limits is flagged for you to decide.
      </p>
    ),
  },
  {
    topic: "Registration and payments",
    q: "How do I export registrations or payments?",
    a: <p>Go to Director › Dashboard. The Registrations CSV and Payments CSV buttons download files that open in any spreadsheet.</p>,
  },
  {
    topic: "Registration and payments",
    q: "How do prize money (moneyball) divisions work?",
    a: (
      <>
        <p>
          Any division can pay prize money. Part of its division fees goes into a prize pool, split among up to three places. The tournament entry fee
          never goes in. Players see the pool when they sign up. When you draw the bracket, the pool is locked in, and each medal shows what that team won.
        </p>
        <p>
          Ordinal doesn&apos;t pay winners. You do, usually within 30 days. Prize divisions follow the{" "}
          <SiteLink to={LEGAL_PATHS.prize}>Prize Division Rules</SiteLink>. It&apos;s up to you to check that prize play is allowed where you hold the event, and
          to handle any tax forms.
        </p>
      </>
    ),
  },

  // ---- Brackets and seeding
  {
    topic: "Brackets and seeding",
    q: "Which formats can I run?",
    a: (
      <p>
        You can run round robin (once or twice through), single elimination, double elimination, or pools that lead into a playoff. Matches can be one game
        or best of 3. Games go to 11, 15 or 21, and pools and playoffs can use different scores. Single elimination can add a match for 3rd place.
      </p>
    ),
  },
  {
    topic: "Brackets and seeding",
    q: "How do I seed a division?",
    a: (
      <p>
        In Director › Registration &amp; payments, open the division. Auto-seed by team DUPR, team ORS (Ordinal&apos;s own rating), or the higher of the two.
        The team with the highest rating gets seed 1. Teams with an unrated player or no partner go last. Use ▲▼ to change the order before you draw.
      </p>
    ),
  },
  {
    topic: "Brackets and seeding",
    q: "How does Auto-seed handle unrated players?",
    a: SeedingHelp(), // called directly (it has no hooks) so the FAQ search can read its words
  },
  {
    topic: "Brackets and seeding",
    q: "What does “Draw bracket” do?",
    a: (
      <p>
        It puts the division&apos;s confirmed teams into a bracket, in the seed order shown. Each player&apos;s account is linked, so they can enter their own
        scores right away. Teams that aren&apos;t confirmed or are on the waitlist are left out. If you didn&apos;t set a refund date, drawing also ends refunds.
        You can only draw a division once, so check the seed order first. Draw them all from Director › Draw brackets: check the ones you want and draw them together.
      </p>
    ),
  },
  {
    topic: "Brackets and seeding",
    q: "Can I make a bracket without registration, from a list of names?",
    a: (
      <p>
        Yes: Director › + New bracket. Paste the teams one per line, best seed first, with partners separated by “/”. Give players their{" "}
        <strong>claim codes</strong> (Director › Players and claim codes) so they can link their accounts and enter scores.
      </p>
    ),
  },
  {
    topic: "Brackets and seeding",
    q: "How do I stop tomorrow's divisions from taking courts today?",
    a: (
      <p>
        Give the bracket a start time in <strong>Director › Start times</strong>, before or after the draw. Times are in the tournament&apos;s own time zone, wherever you are when you set them. Ordinal won&apos;t call its matches before then. On the bracket page you can also{" "}
        <strong>Start now</strong>, <strong>Pause</strong> (matches already on court carry on, no new ones are called), or limit the bracket to certain courts.
      </p>
    ),
  },
  {
    topic: "Brackets and seeding",
    q: "Will my schedule finish on time?",
    a: (
      <p>
        Open Director › Schedule simulator. It plays out the rest of the event using the same rules as game day. It shows when the last match should end,
        how busy each court is, and any bracket that can&apos;t finish. Try more courts, new start times, longer or shorter games, more rest, or full
        divisions. Nothing changes until you apply it.
      </p>
    ),
  },
  {
    topic: "Brackets and seeding",
    q: "How do I keep each bracket on its own courts?",
    a: (
      <p>
        Set <strong>Courts per bracket</strong> in the Schedule simulator, or in Director › Settings. With 9 courts and up to 3 per bracket, three brackets play at once: the first on Courts 1–3, the
        next on 4–6, then 7–9. As teams are knocked out, a bracket needs fewer courts, and the ones it gives up go to the next bracket. Brackets start in order of start time. To
        pick the exact courts for a bracket, open it and choose its courts.
      </p>
    ),
  },

  // ---- Game day
  {
    topic: "Game day",
    q: "How are matches sent to courts?",
    a: (
      <p>
        Turn on <strong>Automatically send ready matches to free courts</strong> in Director › Settings. Then each time a court opens up, Ordinal calls the
        best match that&apos;s ready. Earlier rounds go first, so every division keeps moving. It skips anyone who is on another court or still resting. The
        Courts page shows why a match is waiting. You can still send a match to a court yourself, move it, or take it off.
      </p>
    ),
  },
  {
    topic: "Game day",
    q: "How should I run check-in?",
    a: (
      <ul>
        <li>
          <strong>Players do it themselves:</strong> Director › Check-in shows a 5-digit code on days with play. Post it at the desk. Players tap{" "}
          <strong>Check in</strong> on their tournament page and type it in. Everyone uses the same code.
        </li>
        <li>
          Players see the button on the day their bracket starts, and on later days if they&apos;re still playing. Set each bracket&apos;s time in{" "}
          <strong>Director › Start times</strong>. Without one, the button shows on every day of the tournament.
        </li>
        <li>
          <strong>Check-ins restart every day at 3 AM</strong>, with a new code, so a late night isn&apos;t cut off. You don&apos;t need to clear anything.
        </li>
        <li>
          <strong>You and your co-directors can do it too:</strong> the same page lists everyone, with a search and Here / Not here filters. No code needed.
        </li>
        <li>
          Turn on <strong>Require check-in before matches are called</strong> to keep a match off court until everyone in it has checked in. Players with alerts
          on get a reminder, then a last call at your no-show time.
        </li>
        <li>If you leave it off, check-in is just a record. Matches are called either way.</li>
      </ul>
    ),
  },
  {
    topic: "Game day",
    q: "Who enters scores?",
    a: (
      <p>
        Players enter their own. The other team confirms it or disputes it. If they don&apos;t answer, it confirms itself after the time you set in Director ›
        Settings. Any score you or a co-director enters is final right away.
      </p>
    ),
  },
  {
    topic: "Game day",
    q: "A score is wrong or disputed. What do I do?",
    a: (
      <p>
        Disputes show at the top of the Director page under <strong>Needs you</strong>. Enter the right score on the match, and it&apos;s final. If your fix
        changes who moved on, Ordinal redoes the rest of the bracket. Any later scores that no longer fit are marked <strong>Needs fixing</strong>, so you
        can check them. Ordinal doesn&apos;t guess.
      </p>
    ),
  },
  {
    topic: "Game day",
    q: "Can I put the court board on a TV?",
    a: <p>Yes. Open Courts and choose TV mode on a screen at the venue. It updates live as matches are called and finished.</p>,
  },
  {
    topic: "Game day",
    q: "Do I need to keep a laptop open for the event to run?",
    a: (
      <p>
        No. Ordinal runs on the server: courts fill, holds expire and scores auto-confirm even with every screen closed. A phone is enough to run the desk.
      </p>
    ),
  },

  // ---- Players and alerts
  {
    topic: "Players and alerts",
    q: "How do players find out they're up?",
    a: (
      <p>
        Players who turn on alerts on their Account page get an email or text when they&apos;re called to a court, plus results and what&apos;s next. Anyone, even
        without an account, can follow players and brackets and turn on browser notifications. Tell players to set alerts up before the event.
      </p>
    ),
  },
  {
    topic: "Players and alerts",
    q: "What is a claim code?",
    a: (
      <p>
        Each player has a code, listed in Director › Players and claim codes. It links a player in a bracket to their Ordinal account. Players who signed up
        through Ordinal are linked on their own when you draw. So you mostly need claim codes for brackets you typed in yourself.
      </p>
    ),
  },
  {
    topic: "Players and alerts",
    q: "What's ORS, and how is it different from DUPR?",
    a: (
      <p>
        ORS is Ordinal&apos;s own rating, worked out from each player&apos;s last 50 matches on Ordinal. DUPR is a separate rating players can link to their account. Ordinal
        isn&apos;t affiliated with DUPR. You can seed by either, or the higher of the two.
      </p>
    ),
  },
  {
    topic: "Players and alerts",
    q: "Is ORS worked out right away? Does it move after each match?",
    a: OrsTimingHelp(), // called directly (it has no hooks) so the FAQ search can read its words
  },
  {
    topic: "Players and alerts",
    q: "Can I stop a tournament or league from changing players' ORS?",
    a: (
      <ul>
        <li>Yes. Matches count toward ORS by default. To turn it off for a tournament, uncheck &ldquo;Matches count toward players&apos; ORS&rdquo; in Director › Settings.</li>
        <li>For a league, uncheck &ldquo;Games count toward players&apos; ORS&rdquo; when you create or edit it.</li>
        <li>Turning it off or on re-rates everyone within a few seconds, including matches already played.</li>
        <li>For a tournament, only the Tournament Director can change it, not desk staff.</li>
      </ul>
    ),
  },
  {
    topic: "Players and alerts",
    q: "Where can players see their ORS history?",
    a: (
      <p>
        On their own ORS page (Your ORS on their profile, or Stats and graph on their Account page). It shows their current rating, this year&apos;s change,
        high, record and points won, a graph of how their rating moved through the year, and the full match list. Only the player can see it.
      </p>
    ),
  },
  {
    topic: "Players and alerts",
    q: "Can I see a player's date of birth?",
    a: (
      <p>
        No. For age-limited divisions you see whether each player meets the limit, not their date of birth. You do see what you need to run the event: their name,
        email, partner, payment and check-in status, and DUPR.
      </p>
    ),
  },
  {
    topic: "Players and alerts",
    q: "Can I delete my own account?",
    a: (
      <p>
        Yes, from your Account page. As a director you&apos;ll be asked first to hand over any tournament or club you&apos;re the only
        Tournament Director of, and any league you&apos;re still running.
      </p>
    ),
  },

  // ---- Staff, clubs and leagues
  {
    topic: "Staff, clubs and leagues",
    q: "What can each role do?",
    a: (
      <ul>
        <li>
          <strong>Tournament Director</strong>: everything, including setup, fees, refunds, deleting brackets and giving people roles.
        </li>
        <li>
          <strong>Co-Tournament Director</strong>: game day. Scores, courts, brackets, start times, check-in, desk payments and claim codes.
        </li>
        <li>
          <strong>Check-in Desk</strong>: sees the daily code and checks players in. No phone numbers, payments or scores.
        </li>
        <li>
          <strong>Scorekeeper</strong>: enters and corrects any score, and sends matches to courts. Good for referees too.
        </li>
        <li>
          <strong>Club Admin</strong>: the club&apos;s name, colors and payouts. No tournament tools.
        </li>
        <li>
          <strong>Player</strong>: a club member with no staff tools.
        </li>
      </ul>
    ),
  },
  {
    topic: "Staff, clubs and leagues",
    q: "How do I add helpers and pick their roles?",
    a: (
      <ul>
        <li>Open your club&apos;s page and use <strong>Invite people</strong>. Enter their email and tick one or more roles.</li>
        <li>To change someone&apos;s roles later, choose <strong>Change roles</strong> next to their name.</li>
        <li>Roles add up. Someone can work check-in and keep score.</li>
        <li>Roles cover all of your club&apos;s tournaments, and no other club&apos;s.</li>
        <li>To add another Tournament Director, ask them to apply. Ordinal approves them.</li>
      </ul>
    ),
  },
  {
    topic: "Registration and payments",
    q: "What does Ordinal cost?",
    a: (
      <ul>
        <li>Running tournaments and leagues is free for you.</li>
        <li>Players who pay online pay Ordinal&apos;s <strong>{formatMoney(SERVICE_FEE_CENTS)} service fee</strong> on top, once per tournament or league season.</li>
        <li>Players who pay you at the desk don&apos;t pay a service fee.</li>
        <li>Stripe&apos;s card fee comes out of your club&apos;s share. Stripe keeps it if you refund a player.</li>
        <li>A player who gets back everything they paid online gets the service fee back too.</li>
      </ul>
    ),
  },
  {
    topic: "Staff, clubs and leagues",
    q: "What does a club do for me?",
    a: (
      <p>
        A club lets a group run tournaments together. Invite your helpers once, and they can help run every event the club hosts. Each event
        shows the club&apos;s colors and tagline. Players can follow the club to hear when sign-ups open. And the club gets paid into its own Stripe account.
      </p>
    ),
  },
  {
    topic: "Staff, clubs and leagues",
    q: "Can I charge for a league?",
    a: (
      <ul>
        <li>Yes. Set a <strong>Season fee per player</strong> when you create or edit the league. Leave it empty for a free league.</li>
        <li>Players join with your link, then pay online or pay you. Online payments go to your club, so a club admin needs to set up payouts first.</li>
        <li>Players who pay online also pay Ordinal&apos;s {formatMoney(SERVICE_FEE_CENTS)} service fee, once per season.</li>
        <li>On the <strong>Players</strong> tab you can mark a player paid, waive their fee or refund them. Unpaid players are marked at check-in.</li>
        <li>Players who leave before the first session starts are refunded. After that, it&apos;s up to you.</li>
        <li>If you change the price, players who already paid aren&apos;t charged again.</li>
      </ul>
    ),
  },
  {
    topic: "Staff, clubs and leagues",
    q: "How do leagues work?",
    a: (
      <p>
        Leagues (on My events, choose Create event, then League) set up a weekly season: day and time, first session, number of weeks, courts, rounds per session and a player limit. Each session,
        check in who showed up and Ordinal builds rotating-partner doubles rounds with fair sit-outs. Standings rank by games won, then point difference. Running
        a league is free. You can also charge players a season fee.
      </p>
    ),
  },
  {
    topic: "Staff, clubs and leagues",
    q: "Who can enter and confirm league scores?",
    a: (
      <ul>
        <li>Scores open once you start the session. Anyone checked in can enter a score for any match.</li>
        <li>
          A player&apos;s score says <strong>Not confirmed</strong> until another player in that match, or you, confirms it. It doesn&apos;t count in the
          standings or ORS until then.
        </li>
        <li>Scores you enter count right away. You can also confirm every waiting score at once.</li>
        <li>Only you can change a confirmed score.</li>
      </ul>
    ),
  },
  {
    topic: "Staff, clubs and leagues",
    q: "Who gets first choice in a league match?",
    a: (
      <ul>
        <li>Each match shows which team picks to serve or receive first.</li>
        <li>In Round 1 of the league&apos;s first session, it&apos;s a random draw.</li>
        <li>After that, it goes to the team more likely to win, going by confirmed scores in this league. It doesn&apos;t use anyone&apos;s ORS.</li>
        <li>If it&apos;s even, it&apos;s a random draw.</li>
      </ul>
    ),
  },
  {
    topic: "Staff, clubs and leagues",
    q: "Can I change league match-ups?",
    a: (
      <ul>
        <li>
          Yes. Start the session, then tap <strong>Edit match-ups</strong> on a round. You can swap players, change courts, and add or remove games.
        </li>
        <li>Someone came late? Pick them for a game and they&apos;re checked in.</li>
        <li>You can add a round. To remove one with no scores, open its match-ups and tap <strong>Remove round</strong>. In formats where winners move up, each round comes from the last one, so you can only edit the latest.</li>
        <li>In a team league you pick which teams meet, then who plays each game.</li>
        <li>A game with a score keeps its players. Clear the score first to change them.</li>
      </ul>
    ),
  },
];

const STEPS: { title: string; body: ReactNode }[] = [
  {
    title: "Create the tournament",
    body: (
      <>
        Choose <strong>Create event</strong> on the My events page, then <strong>Tournament</strong>. Pick your club (if you have one), then the name, venue, dates and number of courts. Start with
        the standard divisions if you run the usual skill levels.
      </>
    ),
  },
  {
    title: "Set up registration",
    body: (
      <>
        In <strong>Director › Registration &amp; payments</strong>, set the entry fee, how long a new team holds its spot, the waitlist claim time and your refund
        date. Remove the divisions you won&apos;t run, add your own, and set each one&apos;s fee, team limit, start time and any age or rating limits.
      </>
    ),
  },
  {
    title: "Check payments",
    body: (
      <>
        For a club&apos;s tournament, make sure a club admin has finished <strong>Stripe setup</strong> on the club page so players can pay online. Until then, players
        can still register and pay you at the desk.
      </>
    ),
  },
  {
    title: "Make it look good and open sign-ups",
    body: (
      <>
        Add a flyer and sponsors (<strong>Director › Flyer and sponsors</strong>), then switch <strong>Registration open</strong> on and share the tournament link.
        Watch sign-ups and money on the <strong>Dashboard</strong>.
      </>
    ),
  },
  {
    title: "Add your helpers",
    body: (
      <>
        Add co-directors in <strong>Director › Tournament settings › Staff</strong> using their Ordinal account email, so they can run courts, scores and check-in on
        the day.
      </>
    ),
  },
  {
    title: "Seed and draw",
    body: (
      <>
        After registration closes, auto-seed each division, adjust with ▲▼, then check the ones that are ready in <strong>Director › Draw brackets</strong> and draw them together. Run the <strong>Schedule simulator</strong> to check
        the day finishes on time, and in <strong>Director › Start times</strong> check the brackets that start together and set their time once, so later divisions don&apos;t take courts early.
      </>
    ),
  },
  {
    title: "Run the day",
    body: (
      <>
        Check players in at <strong>Director › Check-in</strong>, turn on automatic court calls, and put the Courts page on a TV. Players enter and confirm their own
        scores; you only step in for anything under <strong>Needs you</strong>.
      </>
    ),
  },
  {
    title: "Wrap up",
    body: (
      <>
        Medals and results appear as brackets finish. Download the Registrations and Payments CSVs from the Dashboard, and pay any prize-division winners.
      </>
    ),
  },
];

export function DirectorGuidePage() {
  const { user, runsEvents } = useSession();
  useTitle(user && runsEvents ? null : "Page not found");
  const [q, setQ] = useState("");
  const [topic, setTopic] = useState<Topic | "All">("All");
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return FAQS.filter((f) => {
      if (topic !== "All" && f.topic !== topic) return false;
      if (!words.length) return true;
      const text = (f.q + " " + textOf(f.a)).toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [q, topic]);

  if (user === undefined) return <Loading />;
  if (!user || !runsEvents)
    return (
      <div className="empty">
        <p>Page not found.</p>
        <SiteLink className="btn small ghost" to="/tournaments">
          Go to My events
        </SiteLink>
      </div>
    );

  return (
    <article className="guide">
      <h1>Director guide</h1>
      <p className="muted">Everything you need to run a tournament on Ordinal, from setting it up to the last medal. Only directors and club helpers see this page.</p>

      <nav className="card guide-jump" aria-label="On this page">
        <a href="#quick-start">Quick start</a>
        <a href="#faq">Frequently asked questions</a>
      </nav>

      <section id="quick-start" className="guide-section">
        <h2>Quick start</h2>
        <ol className="guide-steps">
          {STEPS.map((s) => (
            <li key={s.title}>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
        <p className="muted small">
          New to Ordinal? Try anything on the demo tournament&apos;s Director page: it can be reset.{" "}
          <SiteLink className="btn small ghost" to={`/t/${DEMO_TOURNAMENT_ID}/director`}>
            Open the demo Director page
          </SiteLink>
        </p>
      </section>

      <section id="faq" className="guide-section">
        <h2>Frequently asked questions</h2>
        <div className="guide-filter">
          <label className="visually-hidden" htmlFor="guide-q">
            Search the questions
          </label>
          <input id="guide-q" type="search" placeholder="Search, e.g. refund, waitlist, TV" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="chips" role="group" aria-label="Topic">
            {(["All", ...TOPICS] as const).map((t) => (
              <button key={t} type="button" className={`chip${topic === t ? " on" : ""}`} aria-pressed={topic === t} onClick={() => setTopic(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="muted">No questions match. Try another word, or pick All.</p>
        ) : (
          TOPICS.filter((t) => shown.some((f) => f.topic === t)).map((t) => (
            <div key={t} className="guide-topic">
              <h3>{t}</h3>
              {shown
                .filter((f) => f.topic === t)
                .map((f) => (
                  <details key={f.q} className="guide-faq" open={q.trim().length > 0}>
                    <summary>{f.q}</summary>
                    <div className="guide-answer">{f.a}</div>
                  </details>
                ))}
            </div>
          ))
        )}
      </section>
    </article>
  );
}

/** Plain text of an answer, for search. */
function textOf(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object" && "props" in node) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}
