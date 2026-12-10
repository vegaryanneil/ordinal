import type { ReactNode } from "react";
import { Link } from "../nav";
import { LEGAL, LEGAL_PATHS } from "../shared/legal";

// Terms of Service, Privacy Policy, Text Message Terms and Prize Division
// Rules. Written in plain words for players, directors and clubs. The
// company details come from src/shared/legal.ts.
//
// These are drafts: have a lawyer review them before launch.

const L = LEGAL;
const Mail = () => <a href={`mailto:${L.email}`}>{L.email}</a>;

function LegalPage({ title, intro, sections, children }: { title: string; intro: ReactNode; sections: [string, string][]; children: ReactNode }) {
  return (
    <article className="legal">
      <h1>{title}</h1>
      <p className="muted small">Effective {L.effective}</p>
      {L.draft && (
        <p className="note legal-draft" role="note">
          Draft: these terms haven&apos;t been finalized or reviewed by a lawyer yet.
        </p>
      )}
      <div className="legal-intro">{intro}</div>
      <nav className="legal-toc card" aria-label="On this page">
        <strong>On this page</strong>
        <ol>
          {sections.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`}>{label}</a>
            </li>
          ))}
        </ol>
      </nav>
      {children}
      <LegalLinks />
    </article>
  );
}

function S({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="legal-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Links to every legal page (page footers, and the bottom of each legal page). */
export function LegalLinks({ className = "legal-links" }: { className?: string }) {
  return (
    <nav className={className} aria-label="Legal">
      <Link to={LEGAL_PATHS.terms}>Terms</Link>
      <Link to={LEGAL_PATHS.privacy}>Privacy</Link>
      <Link to={LEGAL_PATHS.texts}>Text messages</Link>
      <Link to={LEGAL_PATHS.prize}>Prize divisions</Link>
    </nav>
  );
}

// ---------------------------------------------------------------------------

export function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro={
        <p>
          These terms are an agreement between you and {L.company} (&ldquo;Ordinal,&rdquo; &ldquo;we,&rdquo; &ldquo;us&rdquo;) about using Ordinal: the website, the app
          and everything in them. By creating an account, continuing as a guest, registering for an event or running one, you agree to these terms and to our{" "}
          <Link to={LEGAL_PATHS.privacy}>Privacy Policy</Link>. If you don&apos;t agree, please don&apos;t use Ordinal.
        </p>
      }
      sections={[
        ["what", "What Ordinal is"],
        ["who", "Who can use it"],
        ["accounts", "Accounts and guests"],
        ["organizers", "Organizers, clubs and directors"],
        ["play", "Playing: health and safety"],
        ["payments", "Entry fees, payments and refunds"],
        ["prize", "Prize-money divisions"],
        ["results", "Results, ratings and what's public"],
        ["alerts", "Emails, texts and notifications"],
        ["content", "Your content"],
        ["rules", "Fair use"],
        ["ours", "Our service and our rights"],
        ["ending", "Suspending and closing accounts"],
        ["disclaimers", "Disclaimers"],
        ["liability", "Limits on our liability"],
        ["indemnity", "Your responsibility for claims"],
        ["disputes", "Disputes and governing law"],
        ["changes", "Changes to these terms"],
        ["contact", "Contact"],
      ]}
    >
      <S id="what" title="1. What Ordinal is">
        <p>
          Ordinal is software for running pickleball tournaments and leagues: registration, brackets, court calls, live scores, check-in, ratings and alerts. Ordinal is
          a tool. We don&apos;t organize, host, insure, referee or supervise events. Each event is run by its organizer (a tournament director, club or league organizer),
          who is responsible for it.
        </p>
      </S>

      <S id="who" title="2. Who can use it">
        <ul>
          <li>
            You must be at least {L.minAge} to create an account. If you&apos;re under 18, you need a parent or guardian&apos;s permission, and they agree to these terms
            for you.
          </li>
          <li>
            Children under {L.minAge} can&apos;t have accounts. A parent, guardian or organizer may list them as a player in an event (name and results only) with a parent or
            guardian&apos;s permission.
          </li>
          <li>If you use Ordinal for a club or organization, you confirm you&apos;re allowed to agree to these terms for it.</li>
        </ul>
      </S>

      <S id="accounts" title="3. Accounts and guests">
        <ul>
          <li>Give accurate information, including your name, and keep your password to yourself. You&apos;re responsible for what happens under your account.</li>
          <li>Tell us right away at <Mail /> if you think someone else is using it.</li>
          <li>
            Guests can look around without an account. Guest access may be limited or ended at any time, and these terms apply to guests too.
          </li>
          <li>
            A claim code links your account to a player in a tournament. Only claim a player that is you. If a player was claimed by mistake, tell the organizer or us.
          </li>
        </ul>
      </S>

      <S id="organizers" title="4. Organizers, clubs and directors">
        <p>If you run an event or a club on Ordinal, you also agree that you:</p>
        <ul>
          <li>Are responsible for your event: its rules, schedule, venue, safety, eligibility checks, results, refunds, prizes and how you treat players.</li>
          <li>
            Have permission to add the people you add (players, staff, partners), and use players&apos; information only to run your events, as our Privacy Policy
            describes.
          </li>
          <li>Collect any waivers, releases, insurance, permits or licenses your event needs. Ordinal doesn&apos;t provide them.</li>
          <li>Follow the laws that apply to you, including about entry fees, prizes, taxes, consumer protection, minors and data protection.</li>
          <li>Keep staff access to people who need it. Directors and co-directors you add can act for your event.</li>
        </ul>
      </S>

      <S id="play" title="5. Playing: health and safety">
        <p>
          Pickleball is a physical sport with a risk of injury. You take part in events at your own risk, and you&apos;re responsible for being fit to play. Questions about
          an event&apos;s safety, conduct or rules go to its organizer. Ordinal isn&apos;t responsible for anything that happens at a venue or during play.
        </p>
      </S>

      <S id="payments" title="6. Entry fees, payments and refunds">
        <ul>
          <li>
            Organizers set their own entry fees, holds, waitlists and refund deadlines, and each event&apos;s registration page shows them. Paying registers you with the
            organizer, not with Ordinal.
          </li>
          <li>
            Payments are processed by {L.providers.payments}. Your card details go to {L.providers.payments}, not to us, and {L.providers.payments}&apos;s terms apply to the
            payment. Money for an event is paid to its organizer&apos;s connected {L.providers.payments} account.
          </li>
          <li>
            Ordinal may charge a platform fee on events. Any fee is shown before you pay. Unless the law requires otherwise, platform fees aren&apos;t refundable once an
            event has been played.
          </li>
          <li>
            Refunds follow the organizer&apos;s published policy and are paid by the organizer. Ordinal can process refunds the organizer approves, but doesn&apos;t decide
            them. If an event is cancelled, contact its organizer.
          </li>
          <li>Talk to the organizer before disputing a charge with your bank. Chargebacks for events you entered may lead to losing access to registration.</li>
          <li>Prices are in the currency shown. You&apos;re responsible for any taxes that apply to you.</li>
        </ul>
      </S>

      <S id="prize" title="7. Prize-money divisions">
        <p>
          Some divisions pay prizes from entry fees. Our <Link to={LEGAL_PATHS.prize}>Prize Division Rules</Link> apply to them and are part of these terms. Organizers
          run and pay prizes, not Ordinal. Prize divisions are void where prohibited.
        </p>
      </S>

      <S id="results" title="8. Results, ratings and what's public">
        <ul>
          <li>
            Brackets, schedules, scores, standings and players&apos; names are shown to people using Ordinal, including guests, so events can be followed live. Your
            profile collects your results across events.
          </li>
          <li>
            The Ordinal Rating System (ORS) is our own rating, worked out from results entered on Ordinal. It&apos;s for information and seeding, may change as results are
            entered or corrected, and isn&apos;t a guarantee of skill. Ordinal isn&apos;t affiliated with DUPR. DUPR ratings shown here are self-reported by players.
          </li>
          <li>Organizers enter and confirm results. If a result is wrong, ask the event&apos;s organizer to correct it.</li>
        </ul>
      </S>

      <S id="alerts" title="9. Emails, texts and notifications">
        <p>
          We send email that&apos;s part of using Ordinal (sign-in, receipts, invites, registration updates). Match texts are optional and covered by our{" "}
          <Link to={LEGAL_PATHS.texts}>Text Message Terms</Link>. Browser notifications are optional and can be turned off in Ordinal or your browser. Alerts depend on
          networks and devices we don&apos;t control: don&apos;t rely on them alone to be on court on time.
        </p>
      </S>

      <S id="content" title="10. Your content">
        <p>
          You keep ownership of what you add, like flyers, logos, sponsor images, names and descriptions. You give us a non-exclusive, worldwide, royalty-free license to
          host, copy, display and adapt it (for example, resizing a flyer) to run and promote Ordinal and your events. The license ends when you delete the content,
          except for copies in backups and results already shared publicly. Only add content you have the right to use. We may remove content that breaks these terms
          or the law.
        </p>
      </S>

      <S id="rules" title="11. Fair use">
        <p>Don&apos;t:</p>
        <ul>
          <li>Enter false scores, impersonate someone, claim a player who isn&apos;t you, or manipulate ratings.</li>
          <li>Harass, threaten or discriminate against anyone, or post anything unlawful, hateful or sexually explicit.</li>
          <li>Use other people&apos;s information for anything other than the event it was shared for, including marketing or spam.</li>
          <li>Break into accounts or systems, get around limits, scrape Ordinal, or overload it with automated traffic.</li>
          <li>Copy, resell or reverse engineer Ordinal, or use it to build a competing service.</li>
        </ul>
      </S>

      <S id="ours" title="12. Our service and our rights">
        <p>
          Ordinal, its software, design, name and logo belong to {L.company}. We give you a personal, non-transferable right to use Ordinal under these terms. We may
          change, add or remove features. We&apos;ll try to give organizers notice before changes that affect events they&apos;ve already scheduled. Suggestions you send us
          can be used freely.
        </p>
      </S>

      <S id="ending" title="13. Suspending and closing accounts">
        <p>
          You can stop using Ordinal and delete your account from your Account page at any time (see our <Link to={LEGAL_PATHS.privacy}>Privacy Policy</Link>). We may suspend or
          close accounts that break these terms, put others at risk or expose us to legal liability. We&apos;ll tell you why when we can. Sections 6–8 and 10–17 continue
          after an account is closed.
        </p>
      </S>

      <S id="disclaimers" title="14. Disclaimers">
        <p>
          Ordinal is provided &ldquo;as is&rdquo; and &ldquo;as available.&rdquo; To the extent the law allows, we disclaim all warranties, including merchantability,
          fitness for a particular purpose and non-infringement. We don&apos;t promise that Ordinal will be uninterrupted, error-free or always available during an event.
          We don&apos;t promise that results, ratings, schedules or alerts will be accurate or on time. We aren&apos;t responsible for events, organizers, venues, players or
          other users.
        </p>
      </S>

      <S id="liability" title="15. Limits on our liability">
        <p>
          To the extent the law allows, {L.company} won&apos;t be liable for indirect, incidental, special, consequential or punitive damages, or for lost profits, data or
          goodwill. It also won&apos;t be liable for injuries or losses at events. Our total liability for any claim about Ordinal is limited to the greater of the fees you
          paid to Ordinal (not to organizers) in the 12 months before the claim, or $100. Some places don&apos;t allow some of these limits. Where that&apos;s the case,
          they apply as far as the law allows.
        </p>
      </S>

      <S id="indemnity" title="16. Your responsibility for claims">
        <p>
          If someone makes a claim against us because of how you used Ordinal, your content, an event you organized or your breaking these terms, you&apos;ll cover our
          reasonable costs and losses, including legal fees. We&apos;ll tell you about the claim and let you help respond to it.
        </p>
      </S>

      <S id="disputes" title="17. Disputes and governing law">
        <p>
          Please contact us first at <Mail />. Most problems can be sorted out quickly that way. These terms are governed by the laws of {L.state}, without regard to
          its conflict-of-law rules. Disputes are heard in the state or federal courts in {L.county}, {L.state}, and you and we agree to those courts&apos; jurisdiction.
          Either of us may bring a qualifying claim in small-claims court instead.
        </p>
      </S>

      <S id="changes" title="18. Changes to these terms">
        <p>
          We may update these terms. We&apos;ll post the new version here with a new effective date, and tell account holders about significant changes by email or in
          Ordinal before they take effect. If you keep using Ordinal after that, you accept the new terms.
        </p>
      </S>

      <S id="contact" title="19. Contact">
        <p>
          {L.company}
          <br />
          {L.address}
          <br />
          <Mail />
        </p>
      </S>
    </LegalPage>
  );
}

// ---------------------------------------------------------------------------

export function PrivacyPage() {
  const P = L.providers;
  return (
    <LegalPage
      title="Privacy Policy"
      intro={
        <p>
          This policy explains what information Ordinal collects, how it&apos;s used and shared, and the choices you have. {L.company} (&ldquo;we&rdquo;) is
          responsible for it. We don&apos;t sell your personal information, and we don&apos;t show ads.
        </p>
      }
      sections={[
        ["collect", "What we collect"],
        ["use", "How we use it"],
        ["public", "What other people can see"],
        ["share", "Who we share it with"],
        ["cookies", "Cookies and similar storage"],
        ["kids", "Children and teens"],
        ["keep", "How long we keep it"],
        ["choices", "Your choices and rights"],
        ["security", "Security"],
        ["where", "Where your information is stored"],
        ["changes", "Changes to this policy"],
        ["contact", "Contact"],
      ]}
    >
      <S id="collect" title="1. What we collect">
        <h3>You give us</h3>
        <ul>
          <li>
            <strong>Account:</strong> name, email address and password (stored only as a secure hash).
          </li>
          <li>
            <strong>Profile:</strong> optional date of birth (to check age divisions), optional DUPR ID and self-reported DUPR ratings.
          </li>
          <li>
            <strong>Mobile number:</strong> only if you turn on match texts, with the date you agreed to them.
          </li>
          <li>
            <strong>Registration:</strong> the divisions you enter, your partner (by name or email invite), payment status and waitlist place.
          </li>
          <li>
            <strong>Organizers and clubs:</strong> event and club details, flyers, logos and sponsor images, staff you add, and the players you list in an event (usually
            names).
          </li>
          <li>
            <strong>Messages to us:</strong> what you send when you contact us.
          </li>
        </ul>
        <h3>Created when you use Ordinal</h3>
        <ul>
          <li>
            <strong>Event activity:</strong> check-ins, scores entered or confirmed, results, standings and your Ordinal Rating (ORS) and its history.
          </li>
          <li>
            <strong>Records of changes:</strong> who did what in an event (for example, who entered a score), so organizers can sort out mistakes and disputes.
          </li>
          <li>
            <strong>Technical:</strong> IP address, browser and device type, and request logs, used for security, preventing abuse (such as limiting sign-up attempts) and
            fixing problems.
          </li>
          <li>
            <strong>Notifications:</strong> if you turn on browser notifications, the address your browser&apos;s push service gives us, and what you follow.
          </li>
        </ul>
        <h3>From others</h3>
        <ul>
          <li>
            <strong>{P.payments}:</strong> whether a payment or refund succeeded, the amount, and the last digits and brand of the card. We never receive full card numbers.
          </li>
          <li>
            <strong>Organizers and partners:</strong> an organizer may list you as a player, and a partner may invite you by email.
          </li>
        </ul>
      </S>

      <S id="use" title="2. How we use it">
        <ul>
          <li>To run Ordinal: accounts, registration, brackets, court calls, scores, ratings, payments and refunds.</li>
          <li>To send what you ask for or need: sign-in and verification emails, receipts, invites, waitlist offers, and match alerts you turned on.</li>
          <li>To check eligibility for divisions with age or skill limits.</li>
          <li>To keep Ordinal secure, prevent fraud and abuse, and enforce our <Link to={LEGAL_PATHS.terms}>Terms</Link>.</li>
          <li>To understand and improve how Ordinal works, using aggregated or de-identified data where we can.</li>
          <li>To meet legal obligations, such as tax and payment records.</li>
        </ul>
        <p>We don&apos;t use your information for advertising, and we don&apos;t sell or rent it.</p>
      </S>

      <S id="public" title="3. What other people can see">
        <ul>
          <li>
            <strong>Anyone using Ordinal, including guests:</strong> events, brackets, schedules, scores, standings, players&apos; names and ratings, and your public
            profile (your results across events).
          </li>
          <li>
            <strong>Organizers and their staff, for their events:</strong> your registration, including your name, email, partner, payment status, check-in and
            self-reported DUPR. Where a division has age limits, they see whether you meet them, not your date of birth.
          </li>
          <li>
            <strong>Never shown publicly:</strong> your email address, mobile number, date of birth and password.
          </li>
        </ul>
      </S>

      <S id="share" title="4. Who we share it with">
        <ul>
          <li>
            <strong>Organizers</strong> of events you enter or play in, as described above, so they can run them. Organizers must only use it for their events.
          </li>
          <li>
            <strong>Service providers</strong> who work for us under contract and may only use the information to provide their service: {P.hosting} (hosting),{" "}
            {P.payments} (payments), {P.email} (email), {P.texts} (texts) and the push services built into browsers (Apple, Google, Mozilla) for notifications.
          </li>
          <li>
            <strong>Legal and safety:</strong> when the law requires it, or to protect people, Ordinal or the public from harm or fraud.
          </li>
          <li>
            <strong>Business changes:</strong> if Ordinal is merged, acquired or sold, your information may move to the new owner under this policy. We&apos;ll tell you first.
          </li>
        </ul>
        <p>Mobile numbers and text-message consent are never shared with anyone for marketing.</p>
      </S>

      <S id="cookies" title="5. Cookies and similar storage">
        <p>We only use what Ordinal needs to work. There are no advertising or cross-site tracking cookies.</p>
        <ul>
          <li>
            <strong>Sign-in cookies</strong> keep you signed in, or keep your guest session.
          </li>
          <li>
            <strong>Storage on your device</strong> remembers settings like display preferences, what you follow and your seeding choices.
          </li>
        </ul>
        <p>You can clear these in your browser. You&apos;ll be signed out and your settings reset.</p>
      </S>

      <S id="kids" title="6. Children and teens">
        <p>
          Ordinal isn&apos;t for children under {L.minAge}, and we don&apos;t knowingly let them create accounts. Organizers may list younger players in an event (name and
          results) with a parent or guardian&apos;s permission. If you believe a child under {L.minAge} has given us personal information, contact <Mail /> and we&apos;ll
          delete it. Teens 13–17 need a parent or guardian&apos;s permission to use Ordinal.
        </p>
      </S>

      <S id="keep" title="7. How long we keep it">
        <ul>
          <li>
            Account and profile information: while you have an account. When you delete your account (on your Account page) we erase your name, email, password,
            phone, date of birth, DUPR link, alerts, follows and memberships right away.
          </li>
          <li>
            Results in brackets that have been played stay part of the event&apos;s record so standings and other players&apos; ratings stay correct. After you delete
            your account they stay under the name the organizer entered for you, no longer linked to any account.
          </li>
          <li>Payment and refund records: as long as tax and accounting laws require (usually up to 7 years).</li>
          <li>Security logs and records of changes: as long as needed to keep Ordinal secure and settle disputes.</li>
          <li>Your mobile number: until you remove it, reply STOP, or close your account.</li>
        </ul>
      </S>

      <S id="choices" title="8. Your choices and rights">
        <ul>
          <li>Update your name, date of birth, DUPR and alerts in your account at any time.</li>
          <li>Turn off texts (reply STOP, or switch them off in Ordinal), email alerts and browser notifications whenever you like.</li>
          <li>
            Delete your account yourself from your Account page. If you run a tournament, club or league, or are registered for an upcoming event, you&apos;ll be asked
            to hand it over or withdraw first so other people aren&apos;t left stranded.
          </li>
          <li>
            Ask us for a copy of your information, to correct it, or to delete it for you by emailing <Mail /> from the address on your account. We&apos;ll confirm
            it&apos;s you and reply within 30 days, or sooner if your state&apos;s law requires.
          </li>
          <li>
            Depending on where you live (for example, California, Colorado, Connecticut, Virginia or other states with privacy laws), you may have further rights, such
            as to know, correct, delete, or opt out of the sale of personal information or targeted advertising. We don&apos;t sell personal information or do targeted
            advertising. You can use your rights without being treated differently. An authorized agent can make a request for you with proof of permission. If we turn
            down a request, you can appeal by replying to our answer.
          </li>
        </ul>
      </S>

      <S id="security" title="9. Security">
        <p>
          We protect your information with encrypted connections (HTTPS), hashed passwords, limits on sign-in attempts and access limited to people who need it. No
          system is perfectly secure. If a breach affects your information, we&apos;ll tell you as the law requires.
        </p>
      </S>

      <S id="where" title="10. Where your information is stored">
        <p>Ordinal is run from the United States, and your information is stored there. If you use Ordinal from elsewhere, it&apos;s transferred to the US.</p>
      </S>

      <S id="changes" title="11. Changes to this policy">
        <p>
          We&apos;ll post any changes here with a new effective date. If they&apos;re significant, we&apos;ll tell account holders by email or in Ordinal before they take
          effect.
        </p>
      </S>

      <S id="contact" title="12. Contact">
        <p>
          Privacy questions and requests: <Mail />
          <br />
          {L.company}, {L.address}
        </p>
      </S>
    </LegalPage>
  );
}

// ---------------------------------------------------------------------------

export function TextTermsPage() {
  return (
    <LegalPage
      title="Text Message Terms"
      intro={
        <p>
          These terms cover <strong>Ordinal Match Alerts</strong>, the optional text messages Ordinal sends about your matches. They&apos;re part of our{" "}
          <Link to={LEGAL_PATHS.terms}>Terms of Service</Link>.
        </p>
      }
      sections={[
        ["program", "What you'll get"],
        ["consent", "Signing up"],
        ["stop", "Stopping texts and getting help"],
        ["cost", "Cost and carriers"],
        ["privacy", "Your number and privacy"],
      ]}
    >
      <S id="program" title="1. What you'll get">
        <ul>
          <li>A one-time code to confirm your number.</li>
          <li>Alerts about your matches: when you&apos;re called to a court, and a reminder if you haven&apos;t arrived.</li>
          <li>Registration alerts: when a waitlist spot opens for your team, and how long you have to claim it.</li>
        </ul>
        <p>How many texts depends on how much you play: usually a few per match, plus occasional registration alerts. Ordinal Match Alerts never include marketing.</p>
      </S>

      <S id="consent" title="2. Signing up">
        <p>
          You sign up in Ordinal by adding your mobile number, ticking the consent box and entering the code we text you. Texts are sent by an automated system. Agreeing
          to texts isn&apos;t a condition of registering for or buying anything. Only add a number that&apos;s yours, or one you&apos;re allowed to use.
        </p>
      </S>

      <S id="stop" title="3. Stopping texts and getting help">
        <ul>
          <li>
            Reply <strong>STOP</strong> to any text to stop all texts. We&apos;ll send one message confirming you&apos;re unsubscribed. You can also turn texts off or remove
            your number in Ordinal at any time.
          </li>
          <li>
            Reply <strong>HELP</strong> for help, or email <Mail />.
          </li>
          <li>To start again after STOP, turn match texts back on in Ordinal.</li>
        </ul>
      </S>

      <S id="cost" title="4. Cost and carriers">
        <p>
          Ordinal doesn&apos;t charge for texts, but <strong>message and data rates may apply</strong> from your mobile carrier. Carriers aren&apos;t responsible for
          delayed or undelivered messages. Texts may be delayed or not arrive at all, so don&apos;t rely on them alone to be on court on time.
        </p>
      </S>

      <S id="privacy" title="5. Your number and privacy">
        <p>
          We use your number only to send these texts. We keep a record of your consent, and we never sell or share your number or consent with anyone for marketing.
          Texts are sent through {L.providers.texts}. See our <Link to={LEGAL_PATHS.privacy}>Privacy Policy</Link>.
        </p>
      </S>
    </LegalPage>
  );
}

// ---------------------------------------------------------------------------

export function PrizeRulesPage() {
  return (
    <LegalPage
      title="Prize Division Rules"
      intro={
        <p>
          Some divisions are <strong>prize-money divisions</strong>: part of the entry fees goes into a prize pool paid to the top finishers. These rules apply to every
          prize-money division on Ordinal, along with our <Link to={LEGAL_PATHS.terms}>Terms of Service</Link> and the event&apos;s own rules.{" "}
          <strong>Void where prohibited.</strong>
        </p>
      }
      sections={[
        ["who", "Who runs and pays prizes"],
        ["pool", "How the pool works"],
        ["eligible", "Who can win"],
        ["winners", "How winners are decided"],
        ["payment", "Getting paid"],
        ["changes", "Withdrawals, refunds and cancellations"],
        ["law", "Laws and taxes"],
      ]}
    >
      <S id="who" title="1. Who runs and pays prizes">
        <p>
          The event&apos;s organizer runs the division and pays the prizes. Ordinal provides the software that shows the pool and results. Ordinal doesn&apos;t hold, pay
          or guarantee prize money, and isn&apos;t responsible if an organizer doesn&apos;t pay. Questions and claims go to the organizer.
        </p>
      </S>

      <S id="pool" title="2. How the pool works">
        <ul>
          <li>
            The organizer sets what share of the division&apos;s entry fees goes into the pool and how it&apos;s split (for example, 50% to 1st, 30% to 2nd, 20% to 3rd).
            The division&apos;s registration page shows them before you enter.
          </li>
          <li>
            The pool grows only from entry fees actually paid, after refunds. Until the bracket is drawn, the amount shown is the pool so far and can change. The
            &ldquo;up to&rdquo; amount assumes the division fills and isn&apos;t promised.
          </li>
          <li>When the bracket is drawn, the pool and split are fixed. That&apos;s the amount that will be paid.</li>
          <li>Payouts are rounded to the cent. Any leftover cents go to the top finisher.</li>
          <li>Teams that share a place (for example, two 3rd places when there&apos;s no 3rd-place match) split that place&apos;s prize equally.</li>
        </ul>
      </S>

      <S id="eligible" title="3. Who can win">
        <ul>
          <li>Entrants must be registered, paid and eligible for the division under the event&apos;s rules, including any age or skill limits.</li>
          <li>The organizer may require ID or proof of rating, and may disqualify entrants who break the event&apos;s rules or play under a false identity or rating.</li>
          <li>Players under 18 may only take part with a parent or guardian&apos;s permission, and prizes are paid to that parent or guardian.</li>
          <li>The organizer decides whether staff and their families can enter.</li>
        </ul>
      </S>

      <S id="winners" title="4. How winners are decided">
        <p>
          Prizes are won by playing: final places come from the results of matches in the division&apos;s bracket, under the event&apos;s format and scoring rules. Chance
          plays no part in who wins. The organizer settles disputed scores, ties, defaults and withdrawals during play, and their decision is final. A team that
          withdraws or is disqualified gives up its prize, and the organizer decides how that place is filled.
        </p>
      </S>

      <S id="payment" title="5. Getting paid">
        <ul>
          <li>The organizer pays winners in the way and on the timeline they announce. If they don&apos;t say, it&apos;s within 30 days of the event.</li>
          <li>Doubles prizes are paid to the team and split equally between partners unless the team tells the organizer otherwise.</li>
          <li>Winners may need to give tax information (for example, a W-9) before being paid. Prizes that go unclaimed for 90 days may be forfeited.</li>
        </ul>
      </S>

      <S id="changes" title="6. Withdrawals, refunds and cancellations">
        <p>
          Entry fees are refunded under the event&apos;s refund policy, and refunds made before the draw lower the pool. If a division is cancelled before it&apos;s played,
          the organizer refunds its entry fees and no prizes are paid. If play is stopped partway through, the organizer decides how the pool is split or refunded and
          announces it.
        </p>
      </S>

      <S id="law" title="7. Laws and taxes">
        <ul>
          <li>
            Organizers are responsible for making sure prize divisions are allowed where they hold them, and for any registration, bonding, reporting or tax
            withholding required (including tax forms for prizes above reporting thresholds).
          </li>
          <li>Winners are responsible for any taxes on their prizes.</li>
          <li>Prize divisions are void where prohibited or restricted by law.</li>
        </ul>
      </S>
    </LegalPage>
  );
}
