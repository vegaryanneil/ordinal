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
      <LegalLinks label="All legal pages" />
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
export function LegalLinks({ className = "legal-links", label = "Legal" }: { className?: string; label?: string }) {
  return (
    <nav className={className} aria-label={label}>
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
          These terms are a deal between you and {L.company} (&ldquo;Ordinal,&rdquo; &ldquo;we,&rdquo; &ldquo;us&rdquo;). They cover using Ordinal: the
          website, the app and everything in them. You agree to these terms and our <Link to={LEGAL_PATHS.privacy}>Privacy Policy</Link> when you make an
          account, look around as a guest, sign up for an event, or run one. If you don&apos;t agree, please don&apos;t use Ordinal.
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
        ["copyright", "Copyright complaints"],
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
          Ordinal is an app for running pickleball tournaments and leagues. It handles sign-ups, brackets, court calls, live scores, check-in, ratings and
          alerts. Ordinal is a tool. We don&apos;t plan, host, insure, referee or watch over events. Each event is run by its organizer, such as a tournament
          director, club or league organizer. The organizer is in charge of the event.
        </p>
        <p>Pictures of the app on our site are examples. The names, scores and ratings in them are made up.</p>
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
          <li>If you use Ordinal for a club or group, you promise you&apos;re allowed to agree to these terms for it.</li>
        </ul>
      </S>

      <S id="accounts" title="3. Accounts and guests">
        <ul>
          <li>Give true details, including your real name, and keep your password to yourself. You&apos;re in charge of anything done with your account.</li>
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
          <li>Are in charge of your event. That includes its rules, schedule, place, safety, who can enter, results, refunds, prizes, and how you treat players.</li>
          <li>
            Have permission to add the people you add, like players, staff and partners. You&apos;ll use players&apos; details only to run your events, as
            our Privacy Policy says.
          </li>
          <li>Collect any waivers, releases, insurance, permits or licenses your event needs. Ordinal doesn&apos;t provide them.</li>
          <li>Follow the laws that apply to you. These include laws about entry fees, prizes, taxes, buyers&apos; rights, kids and personal data.</li>
          <li>Keep staff access to people who need it. Directors and co-directors you add can act for your event.</li>
        </ul>
      </S>

      <S id="play" title="5. Playing: health and safety">
        <p>
          Pickleball is a sport, and you can get hurt playing it. You play at your own risk, and it&apos;s up to you to be fit to play. Ask the organizer
          about an event&apos;s safety, behavior or rules. Ordinal isn&apos;t responsible for anything that happens at a venue or during play.
        </p>
      </S>

      <S id="payments" title="6. Entry fees, payments and refunds">
        <ul>
          <li>
            Organizers set their own entry fees, waitlists and refund dates. Each event&apos;s sign-up page shows them. When you pay, you sign up with the
            organizer, not with Ordinal.
          </li>
          <li>
            Not every event takes payments online. When one does, {L.providers.payments} handles them. Your card details go to {L.providers.payments}, not to us, and {L.providers.payments}&apos;s terms apply to
            the payment. Money for an event goes to the organizer&apos;s {L.providers.payments} account.
          </li>
          <li>
            Ordinal may charge a service fee on events. You&apos;ll see any fee before you pay. Once an event has been played, service fees can&apos;t be
            refunded, unless the law says they must be.
          </li>
          <li>
            Refunds follow the organizer&apos;s refund rules, and the organizer pays them. Ordinal can send a refund the organizer approves, but we don&apos;t
            decide who gets one. If an event is called off, contact its organizer.
          </li>
          <li>Talk to the organizer before you dispute a charge with your bank. If you reverse a charge for an event you entered, you may lose the ability to sign up for events.</li>
          <li>Prices are in the currency shown. You&apos;re responsible for any taxes that apply to you.</li>
        </ul>
      </S>

      <S id="prize" title="7. Prize-money divisions">
        <p>
          Some divisions pay prizes out of entry fees. Our <Link to={LEGAL_PATHS.prize}>Prize Division Rules</Link> apply to them and are part of these terms.
          Organizers run and pay prizes, not Ordinal. Prize divisions are void where the law doesn&apos;t allow them.
        </p>
      </S>

      <S id="results" title="8. Results, ratings and what's public">
        <ul>
          <li>
            Anyone using Ordinal, including guests, can see brackets, schedules, scores, standings and players&apos; names. That way, people can follow events
            live. Your profile shows your results from all your events.
          </li>
          <li>
            The Ordinal Rating System (ORS) is our own rating. We work it out from results entered on Ordinal. It&apos;s used for information and seeding. It
            can change as results are added or fixed, and it doesn&apos;t promise how well anyone plays. Ordinal isn&apos;t part of DUPR. Players enter their own
            DUPR ratings here.
          </li>
          <li>Organizers enter and confirm results. If a result is wrong, ask the event&apos;s organizer to correct it.</li>
        </ul>
      </S>

      <S id="alerts" title="9. Emails, texts and notifications">
        <p>
          We send emails you need to use Ordinal, like sign-in links, receipts, invites and sign-up updates. Match texts are up to you, and our{" "}
          <Link to={LEGAL_PATHS.texts}>Text Message Terms</Link> cover them. Browser alerts are up to you too, and you can turn them off in Ordinal or in your
          browser. Alerts depend on phone networks and devices we don&apos;t control. Don&apos;t count on them alone to get you to your court on time.
        </p>
      </S>

      <S id="content" title="10. Your content">
        <p>
          You still own what you add, like flyers, logos, sponsor images, profile photos, names and descriptions. You give us permission to store, copy, show and adjust it
          (for example, resizing a flyer) to run and promote Ordinal and your events. We don&apos;t pay for this permission, it isn&apos;t only ours, and it
          covers the whole world. (Legally, this is a non-exclusive, worldwide, royalty-free license.) It ends when you delete the content, except for backup
          copies and results already shown in public. Only add things you have the right to use. We check profile photos before they show, and we may turn down or remove anything that breaks these terms or the law.
        </p>
      </S>

      <S id="copyright" title="11. Copyright complaints">
        <p>If you think something on Ordinal copies your work without permission, email <Mail /> or write to the address under Contact. Include:</p>
        <ul>
          <li>What work is yours, and a link to where the copy is on Ordinal.</li>
          <li>Your name, address, phone number and email.</li>
          <li>A statement that you honestly believe the use isn&apos;t allowed by the owner, its agent or the law.</li>
          <li>A statement, under penalty of perjury, that your notice is accurate and you own the work or can act for its owner.</li>
          <li>Your signature. Typing your full name counts.</li>
        </ul>
        <p>
          We&apos;ll take down what we agree to remove and tell the person who posted it. They can write back if they think it was a mistake. We close the accounts of
          people who keep doing it.
        </p>
      </S>

      <S id="rules" title="12. Fair use">
        <p>Don&apos;t:</p>
        <ul>
          <li>Enter fake scores, pretend to be someone else, claim a player who isn&apos;t you, or cheat the ratings.</li>
          <li>Bully, threaten or treat anyone unfairly because of who they are. Don&apos;t post anything illegal, hateful or sexual.</li>
          <li>Use other people&apos;s details for anything except the event they were shared for. That means no ads or spam.</li>
          <li>Break into accounts or systems, or get around our limits. Don&apos;t use bots to copy data off Ordinal or flood it with traffic.</li>
          <li>Copy or resell Ordinal, take it apart to see how it works, or use it to build a rival service.</li>
        </ul>
      </S>

      <S id="ours" title="13. Our service and our rights">
        <p>
          Ordinal and its software, design, name and logo belong to {L.company}. We give you a personal right to use Ordinal under these terms. You can&apos;t
          pass this right on to someone else. We may change, add or remove features. We&apos;ll try to warn organizers before changes that affect events
          they&apos;ve already planned. We may use any ideas you send us.
        </p>
      </S>

      <S id="ending" title="14. Suspending and closing accounts">
        <p>
          You can stop using Ordinal and delete your account from your Account page at any time (see our <Link to={LEGAL_PATHS.privacy}>Privacy Policy</Link>).
          We may pause or close accounts that break these terms, put others at risk, or could get us into legal trouble. We&apos;ll tell you why when we can.
          Sections 6–8 and 10–18 still apply after an account is closed.
        </p>
      </S>

      <S id="disclaimers" title="15. Disclaimers">
        <p>
          We offer Ordinal &ldquo;as is&rdquo; and &ldquo;as available.&rdquo; That means we make no promises about it beyond what&apos;s written in these terms,
          as far as the law allows. In legal terms, we disclaim all warranties, including merchantability, fitness for a particular purpose and
          non-infringement. We don&apos;t promise that Ordinal will always work, have no mistakes, or be up during an event. We don&apos;t promise that results,
          ratings, schedules or alerts will be right or on time. We aren&apos;t responsible for events, organizers, venues, players or other users.
        </p>
      </S>

      <S id="liability" title="16. Limits on our liability">
        <p>
          As far as the law allows, {L.company} won&apos;t pay for losses that come from using Ordinal in a roundabout way. That includes lost profits, lost
          data or harm to your reputation. (In legal terms, we aren&apos;t liable for indirect, incidental, special, consequential or punitive damages.) We also
          won&apos;t pay for injuries or losses at events. For any claim about Ordinal, the most we&apos;ll pay is whichever is more: $100, or the fees you paid
          to Ordinal (not to organizers) in the 12 months before the claim. Some places don&apos;t allow some of these limits. There, they apply as far as the
          law allows.
        </p>
      </S>

      <S id="indemnity" title="17. Your responsibility for claims">
        <p>
          Someone might make a claim against us because of how you used Ordinal, something you posted, an event you ran, or you breaking these terms. If so,
          you&apos;ll pay our fair costs and losses, including lawyers&apos; fees. We&apos;ll tell you about the claim and let you help answer it.
        </p>
      </S>

      <S id="disputes" title="18. Disputes and governing law">
        <p>
          Please contact us first at <Mail />. Most problems can be fixed quickly that way. The laws of {L.state} apply to these terms, even if another
          place&apos;s laws would normally apply. Disputes go to the state or federal courts in {L.county}, {L.state}, and we both agree to use those courts.
          Either of us may take a claim to small claims court instead, if it qualifies.
        </p>
      </S>

      <S id="changes" title="19. Changes to these terms">
        <p>
          We may update these terms. We&apos;ll post the new version here with a new start date. For big changes, we&apos;ll tell account holders by email or in
          Ordinal before the changes start. If you keep using Ordinal after that, you accept the new terms.
        </p>
      </S>

      <S id="contact" title="20. Contact">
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
          This policy explains what information Ordinal collects, how we use and share it, and what choices you have. {L.company} (&ldquo;we&rdquo;) is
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
            <strong>Account:</strong> your name, email address and password. We store the password in a scrambled form that can&apos;t be read back.
          </li>
          <li>
            <strong>Profile:</strong> your city and state, so other players can find you. Your date of birth, if you add it, to check age limits. Your gender, if you add it, to point you to men&apos;s,
            women&apos;s and mixed divisions. Your DUPR ID and DUPR ratings, if you add them. A profile photo, if you add one. We remove location and
            camera details from it.
          </li>
          <li>
            <strong>Mobile number:</strong> when you give it: at sign-up, on your Account page, or when you sign up for an event (events need one, so the
            organizer can reach you). We also keep the date you agreed to texts, if you turned them on. We only text a number after you confirm it with a code.
          </li>
          <li>
            <strong>Sign-ups:</strong> the divisions you enter, your partner, whether you&apos;ve paid, and your place on any waitlist.
          </li>
          <li>
            <strong>Organizers and clubs:</strong> details about your events and club, like flyers, logos and sponsor images. Also your application to be a Tournament Director, the staff you add and their roles, and
            the players you list in an event (usually just names).
          </li>
          <li>
            <strong>Messages to us:</strong> what you send when you contact us.
          </li>
        </ul>
        <h3>Created when you use Ordinal</h3>
        <ul>
          <li>
            <strong>Event activity:</strong> check-ins, scores, results and standings. Also your Ordinal Rating System (ORS) rating and how it changes.
          </li>
          <li>
            <strong>Change history:</strong> who did what in an event, like who entered a score. This helps organizers fix mistakes and settle arguments.
          </li>
          <li>
            <strong>Technical:</strong> your internet (IP) address, your browser and device type, and logs of what was asked of our servers. We use these to
            keep Ordinal safe, stop misuse (like too many sign-in tries) and fix problems.
          </li>
          <li>
            <strong>Browser alerts:</strong> if you turn them on, a delivery address from your browser, and what you follow.
          </li>
        </ul>
        <h3>From others</h3>
        <ul>
          <li>
            <strong>{P.payments}:</strong> whether a payment or refund went through, the amount, and the card brand and last few digits. We never get full card numbers.
          </li>
          <li>
            <strong>Organizers and partners:</strong> an organizer may add you as a player. A partner may invite you by email.
          </li>
        </ul>
      </S>

      <S id="use" title="2. How we use it">
        <ul>
          <li>To run Ordinal: accounts, sign-ups, brackets, court calls, scores, ratings, payments and refunds.</li>
          <li>To send what you ask for or need: sign-in emails, receipts, invites, waitlist offers, and the match alerts you turned on.</li>
          <li>To check if you can enter divisions with age or skill limits.</li>
          <li>To keep Ordinal safe, stop fraud and misuse, and make sure people follow our <Link to={LEGAL_PATHS.terms}>Terms</Link>.</li>
          <li>To learn how Ordinal is used and make it better. Where we can, we use totals or data that doesn&apos;t name anyone.</li>
          <li>To follow the law, like keeping tax and payment records.</li>
        </ul>
        <p>We don&apos;t use your information for advertising, and we don&apos;t sell or rent it.</p>
      </S>

      <S id="public" title="3. What other people can see">
        <ul>
          <li>
            <strong>Anyone using Ordinal, including guests:</strong> events, brackets, schedules and scores. Also standings, and players&apos; names and
            ratings. They can see your profile too, with your results from all your events. If you make it private, it shows them only your first name, last
            initial and current rating. A profile photo shows on your profile once we approve it, unless your profile is private. The people who run Ordinal look
            at each new photo, and at photos someone reports.
          </li>
          <li>
            <strong>Anyone signed in:</strong> your city and state, and the clubs you belong to or have played at. People can search for players by name, club, city
            and state. Rated players can also show in the top 25 for the country, their region or their state. If you make your profile private, you don&apos;t come up in either and none of this shows. If you tell us you&apos;re under 18, we don&apos;t show your
            city or state to anyone else.
          </li>
          <li>
            <strong>Organizers and their staff, for their own events:</strong> your sign-up. That includes your name, email, partner, whether you&apos;ve paid,
            check-in, the DUPR you entered, and your mobile number, so they can reach you on event day. They only see your number while you&apos;re signed
            up for their event: not before, and not after you withdraw. If a division has age limits, they see whether you meet them, but not your date of
            birth. They never see your gender.
          </li>
          <li>
            <strong>Only you can see:</strong> your gender, date of birth and password. Your phone number too, except for the organizers of events you&apos;re
            signed up for. Your email is never public. Only the organizers of events
            you sign up for, the clubs you join, and Ordinal&apos;s site staff can see it. We never track where your device is.
          </li>
        </ul>
      </S>

      <S id="share" title="4. Who we share it with">
        <ul>
          <li>
            <strong>Organizers</strong> of events you enter or play in, as described above, so they can run them. They may only use it for their events.
          </li>
          <li>
            <strong>Companies that help us run Ordinal.</strong> We share only what each one needs to do its job. {P.hosting} runs our
            servers. {P.payments} handles online payments, when an event takes them. {P.email} sends email, and {P.texts} sends texts, when texts are on. The alert services built into browsers (Apple, Google,
            Mozilla) deliver browser alerts.
          </li>
          <li>
            <strong>Law and safety:</strong> when the law requires it, or to protect people, Ordinal or the public from harm or fraud.
          </li>
          <li>
            <strong>Business changes:</strong> if Ordinal is sold or joins another company, your information may move to the new owner under this policy. We&apos;ll tell you first.
          </li>
        </ul>
        <p>We never share phone numbers, or your OK to get texts, with anyone for ads.</p>
      </S>

      <S id="cookies" title="5. Cookies and similar storage">
        <p>
          We only use what Ordinal needs to work. We don&apos;t use cookies for ads or to track you on other sites, and we don&apos;t let other companies track you on ours.
          Some browsers can send a &ldquo;Do Not Track&rdquo; signal. We don&apos;t track you across sites either way, so Ordinal works the same with it on.
        </p>
        <ul>
          <li>
            <strong>Sign-in cookies</strong> keep you signed in, or keep your guest session.
          </li>
          <li>
            <strong>Storage on your device</strong> remembers settings like text size, what you follow, and how you like to seed.
          </li>
        </ul>
        <p>You can clear these in your browser. You&apos;ll be signed out and your settings reset.</p>
      </S>

      <S id="kids" title="6. Children and teens">
        <p>
          Ordinal isn&apos;t for children under {L.minAge}. We don&apos;t knowingly let them make accounts. With a parent or guardian&apos;s OK, organizers may
          list younger players in an event (just their name and results). If you think a child under {L.minAge} has given us personal information, contact{" "}
          <Mail /> and we&apos;ll delete it. If a date of birth shows someone is under {L.minAge}, we don&apos;t save it, and we make the profile private. Teens 13 to 17 need a parent or guardian&apos;s OK to use Ordinal.
        </p>
      </S>

      <S id="keep" title="7. How long we keep it">
        <ul>
          <li>
            Account and profile details: for as long as you have an account. When you delete your account (on your Account page), we erase your name,
            email, password, phone, city, state, gender, date of birth, photo, DUPR link, alerts, follows and memberships right away.
          </li>
          <li>
            Results from matches already played stay in the event&apos;s record. That keeps standings and other players&apos; ratings correct. After you
            delete your account, they stay under the name the organizer typed in, and they&apos;re no longer tied to any account.
          </li>
          <li>Payment and refund records: as long as tax laws require (usually up to 7 years).</li>
          <li>Security logs and change history: as long as we need them to keep Ordinal safe and settle arguments.</li>
          <li>Your mobile number: until you remove it or close your account. Replying STOP ends texts, but it doesn&apos;t erase the number.</li>
        </ul>
      </S>

      <S id="choices" title="8. Your choices and rights">
        <ul>
          <li>Update your name, date of birth, DUPR and alerts in your account at any time.</li>
          <li>Turn off texts, email alerts and browser alerts whenever you like. For texts, reply STOP or switch them off in Ordinal. Emails from clubs you follow have a link to stop them, with no sign-in needed.</li>
          <li>
            Delete your account yourself on your Account page. If you run a tournament, club or league, or you&apos;re signed up for an event, we&apos;ll ask
            you to hand it over or drop out first. That way, other people aren&apos;t left stuck.
          </li>
          <li>
            Ask us for a copy of your information, to fix it, or to delete it for you. Email <Mail /> from the address on your account. We&apos;ll check
            it&apos;s you and reply within 30 days, or sooner if your state&apos;s law says so.
          </li>
          <li>
            Some states have privacy laws that give you more rights, like California, Colorado, Connecticut and Virginia. These may include the right to know
            what we have, fix it, delete it, or say no to its sale or to ads aimed at you. We don&apos;t sell personal information or show you targeted ads. Using
            your rights won&apos;t change how we treat you. Someone can ask for you if they have proof you gave them permission. If we say no to a request, you can
            appeal by replying to our answer.
          </li>
        </ul>
      </S>

      <S id="security" title="9. Security">
        <p>
          We protect your information with secure connections (HTTPS), scrambled passwords, limits on sign-in tries, and access only for people who need it.
          Pages with your personal details are never saved by your browser or anything in between. We don&apos;t say whether a phone number or email has
          an Ordinal account, except to tell you when you sign up that an email is already in use.
          No system is perfectly safe. If someone breaks in and your information is affected, we&apos;ll tell you, as the law requires.
        </p>
      </S>

      <S id="where" title="10. Where your information is stored">
        <p>Ordinal is run from the United States, and your information is stored there. If you use Ordinal from another country, your information is sent to the US.</p>
      </S>

      <S id="changes" title="11. Changes to this policy">
        <p>
          We&apos;ll post any changes here with a new start date. For big changes, we&apos;ll tell account holders by email or in Ordinal before the changes
          start.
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
          These terms cover <strong>Ordinal Match Alerts</strong>, the text messages Ordinal can send about your matches if you want them. They&apos;re part of our{" "}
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
          <li>Alerts about your matches: when you&apos;re called to a court, a reminder if you haven&apos;t arrived, and your result with what&apos;s next.</li>
          <li>Sign-up alerts: when a waitlist spot opens for your team, and how long you have to take it.</li>
        </ul>
        <p>How many texts you get depends on how much you play. It&apos;s usually a few per match, plus a sign-up alert now and then. Ordinal Match Alerts never include ads.</p>
      </S>

      <S id="consent" title="2. Signing up">
        <p>
          To sign up, add your mobile number when you create your account or on your Account page, tick the box to agree, and enter the code we text you.
          We don&apos;t send alerts to a number until it&apos;s confirmed. A computer sends the texts. You don&apos;t
          have to agree to texts to sign up for an event or buy anything. Only add a number that&apos;s yours, or one you&apos;re allowed to use.
        </p>
      </S>

      <S id="stop" title="3. Stopping texts and getting help">
        <ul>
          <li>
            Reply <strong>STOP</strong> to any text to stop all texts. We&apos;ll send one last text to say you&apos;re unsubscribed. You can also turn texts off
            or remove your number in Ordinal at any time.
          </li>
          <li>
            Reply <strong>HELP</strong> for help, or email <Mail />.
          </li>
          <li>To start again after STOP, text <strong>START</strong> to the same number. Then check that match texts are on in Ordinal.</li>
        </ul>
      </S>

      <S id="cost" title="4. Cost and carriers">
        <p>
          Ordinal doesn&apos;t charge for texts, but <strong>message and data rates may apply</strong> from your phone company. Phone companies aren&apos;t
          responsible for texts that are late or never arrive. Texts can be late or get lost, so don&apos;t count on them alone to get you to your court on time.
        </p>
      </S>

      <S id="privacy" title="5. Your number and privacy">
        <p>
          We use your number to send these texts, and the organizers of events you&apos;re signed up for can see it so they can reach you. Organizers don&apos;t
          get your OK to text you: only Ordinal sends these texts. We keep a record that you agreed. We never sell or share your number, or your OK to get texts, with
          anyone for ads. We send texts through {L.providers.texts}. See our <Link to={LEGAL_PATHS.privacy}>Privacy Policy</Link>.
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
          Some divisions are <strong>prize money divisions</strong>. Part of the entry fees goes into a prize pool that&apos;s paid to the top teams. These
          rules apply to every prize money division on Ordinal. So do our <Link to={LEGAL_PATHS.terms}>Terms of Service</Link> and the event&apos;s own rules.{" "}
          <strong>Void where the law doesn&apos;t allow it.</strong>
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
          The event&apos;s organizer runs the division and pays the prizes. Ordinal is just the app that shows the pool and results. Ordinal doesn&apos;t hold,
          pay or promise prize money. We aren&apos;t responsible if an organizer doesn&apos;t pay. Send questions and claims to the organizer.
        </p>
      </S>

      <S id="pool" title="2. How the pool works">
        <ul>
          <li>
            The organizer sets how much of the division&apos;s entry fees goes into the pool. They also set how it&apos;s split, like 50% to 1st, 30% to 2nd and
            20% to 3rd. You can see both on the division&apos;s sign-up page before you enter.
          </li>
          <li>
            The pool only grows from entry fees that were really paid, minus refunds. Until the bracket is drawn, the amount shown is the pool so far, and it
            can change. The &ldquo;up to&rdquo; amount is what the pool would be if the division fills up. It isn&apos;t a promise.
          </li>
          <li>When the bracket is drawn, the pool and split are fixed. That&apos;s the amount that will be paid.</li>
          <li>Prizes are rounded to the cent. Any leftover cents go to the winner.</li>
          <li>Teams that tie for a place split that place&apos;s prize evenly. For example, there can be two 3rd places when there&apos;s no match for 3rd.</li>
        </ul>
      </S>

      <S id="eligible" title="3. Who can win">
        <ul>
          <li>Players must be signed up and paid. The event&apos;s rules, including any age or skill limits, must allow them in the division.</li>
          <li>The organizer may ask for ID or proof of rating. They may remove players who break the rules or play under a fake name or rating.</li>
          <li>Players under 18 can only play with a parent or guardian&apos;s OK. Their prizes are paid to that parent or guardian.</li>
          <li>The organizer decides if staff and their families can enter.</li>
        </ul>
      </S>

      <S id="winners" title="4. How winners are decided">
        <p>
          Prizes are won by playing. Final places come from match results in the division&apos;s bracket, under the event&apos;s format and scoring rules. Luck
          plays no part in who wins. The organizer settles disputed scores, ties, forfeits and teams that drop out during play. Their decision is final. A team
          that drops out or is removed loses its prize, and the organizer decides how to fill that place.
        </p>
      </S>

      <S id="payment" title="5. Getting paid">
        <ul>
          <li>The organizer pays winners the way they say, by the date they say. If they don&apos;t say, it&apos;s within 30 days of the event.</li>
          <li>Doubles prizes go to the team. Partners split them evenly, unless they ask the organizer to split them another way.</li>
          <li>Winners may need to give tax details (like a W-9 form) before they&apos;re paid. Prizes no one claims within 90 days may be lost.</li>
        </ul>
      </S>

      <S id="changes" title="6. Withdrawals, refunds and cancellations">
        <p>
          Entry fees are refunded under the event&apos;s refund rules. Refunds made before the draw make the pool smaller. If a division is called off before
          it&apos;s played, the organizer refunds its entry fees and no prizes are paid. If play stops partway through, the organizer decides how to split or
          refund the pool, and tells everyone.
        </p>
      </S>

      <S id="law" title="7. Laws and taxes">
        <ul>
          <li>
            Organizers must make sure prize divisions are allowed where they hold them. They must also handle anything the law requires, like permits,
            bonds, reports, holding back taxes, and tax forms for larger prizes.
          </li>
          <li>Winners are responsible for any taxes on their prizes.</li>
          <li>Prize divisions are void where the law bans or limits them.</li>
        </ul>
      </S>
    </LegalPage>
  );
}
