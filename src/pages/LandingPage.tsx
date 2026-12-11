import { cityState } from "../shared/address";
import { useEffect, useState } from "react";
import { Link as SiteLink } from "react-router-dom";
import { api, useSession } from "../session";
import { DEMO_TOURNAMENT_ID, type LandingTournament } from "../shared/api";
import { DisplayMenu } from "../ui/display";
import { Wordmark } from "../ui/Logo";
import { jumpTo, onJumpClick } from "../ui/jump";

// The front door for people who aren't signed in: what Ordinal is, and two ways in.
// Players go find a tournament; organizers start a club and host one.

const APP = "/tournaments";
const FIND = "/find";
const HOST = "/clubs/new";
const DEMO = `/t/${DEMO_TOURNAMENT_ID}`;

/** Up to three tournaments people can sign up for right now. Hidden if there are none. */
function OpenTournaments({ onLoaded }: { onLoaded: () => void }) {
  const [list, setList] = useState<LandingTournament[]>([]);
  useEffect(() => {
    // A public teaser: the full list needs an account or a guest session.
    api<LandingTournament[]>("GET", "/api/landing").then(
      ({ status, data }) => {
        if (status !== 200 || !Array.isArray(data)) return;
        setList(data);
        onLoaded();
      },
      () => {},
    );
  }, []);
  if (!list.length) return null;
  return (
    <section className="lp-section" aria-labelledby="lp-open">
      <div className="lp-section-head">
        <h2 id="lp-open">Open for registration</h2>
        <SiteLink to={FIND}>See every tournament</SiteLink>
      </div>
      <ul className="lp-open-list">
        {list.map((t) => (
          <li key={t.id}>
            <SiteLink to={`/t/${encodeURIComponent(t.id)}/register`} className="lp-open-card">
              <strong>{t.name}</strong>
              <span className="muted">{[t.dates || "Dates to be announced", t.venue, cityState(t.address)].filter(Boolean).join(" · ")}</span>
              <span className="lp-open-meta">
                {t.brackets ? `${t.brackets} bracket${t.brackets === 1 ? "" : "s"}` : "Divisions open"} · {t.players} signed up
              </span>
              <span className="lp-open-go">
                Register <span aria-hidden>→</span>
              </span>
            </SiteLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A drawn-in-HTML court call, so the hero shows the product instead of describing it. */
function CourtCallPreview() {
  return (
    <figure className="lp-preview" aria-label="Example: a phone alert telling a team to go to Court 3, and the live score of their match">
      <div className="lp-phone" aria-hidden="true">
        <div className="lp-alert">
          <span className="lp-alert-app">Ordinal · now</span>
          <strong>You&apos;re up on Court 3</strong>
          <span>Mixed Doubles 3.5 · Semifinal vs Fischer / Silva</span>
        </div>
        <div className="lp-match">
          <div className="lp-match-head">
            <span className="lp-court">Court 3</span>
            <span className="lp-live">
              <span className="lp-live-dot" /> Live
            </span>
          </div>
          <div className="lp-team win">
            <span>Ito / Tran</span>
            <span className="lp-games">
              <b>11</b>
              <b>9</b>
              <b>7</b>
            </span>
          </div>
          <div className="lp-team">
            <span>Fischer / Silva</span>
            <span className="lp-games">
              <b>7</b>
              <b>11</b>
              <b>4</b>
            </span>
          </div>
          <div className="lp-next">Next on Court 3: Men&apos;s Doubles 4.0 · Final</div>
        </div>
      </div>
    </figure>
  );
}

const PLAYER_FEATURES = [
  { icon: "📣", title: "Know when you're up", body: "Get a push alert or text the moment your match is called, with the court number. No more hovering by the desk." },
  { icon: "📊", title: "Live brackets and scores", body: "Follow every bracket, court and score as it happens. Star your friends to see where they're playing next." },
  { icon: "🤝", title: "Sign up with your partner", body: "Register and pay online, then invite your partner by email. If a division is full, join the waitlist and we'll offer you the next spot." },
  { icon: "🏅", title: "A profile that travels with you", body: "Your ratings, record and medals from every event in one place, plus achievements to unlock, up to the Triple Crown." },
];

const DIRECTOR_FEATURES = [
  { title: "Any format", body: "Pools into playoffs, single or double elimination, round robin. Seed by rating, then drag to adjust." },
  { title: "Courts that run themselves", body: "Matches go to the next free court automatically, players get called, and court blocks keep each bracket where you want it." },
  { title: "Registration and payments", body: "Divisions with caps, skill and age limits, partner invites and timed waitlist offers. Card payments pay out to your club." },
  { title: "See the day before it starts", body: "The schedule simulator projects when each bracket will finish, so you can add a court or move a start time before anyone arrives." },
  { title: "Check-in and the desk", body: "One-tap check-in, scores confirmed by both teams, and a live court board for the big screen." },
  { title: "Numbers you can hand off", body: "Revenue, sign-ups over time and payout status on one dashboard, with spreadsheet exports for your treasurer." },
];

const STEPS = [
  { title: "Start a club", body: "Free, takes a minute. Invite co-directors and desk staff." },
  { title: "Open registration", body: "Add divisions and limits, then share one link with players." },
  { title: "Run the day", body: "Draw brackets, hit start, and let the courts call themselves." },
];

export function LandingPage() {
  const { user } = useSession();
  const signedIn = !!user;
  // A shared link like /#organizers: jump there once the page has rendered, and again
  // once the tournament cards above have loaded and pushed the section down.
  const jumpToHash = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) requestAnimationFrame(() => jumpTo(id));
  };
  useEffect(jumpToHash, []);
  // Arriving from "Delete my account": say it worked, once, then tidy the address.
  const [deleted] = useState(() => new URLSearchParams(location.search).get("deleted") === "1");
  useEffect(() => {
    if (deleted) history.replaceState(history.state, "", location.pathname + location.hash);
  }, [deleted]);
  return (
    <div className="lp">
      <header className="lp-header">
        <div className="lp-wrap lp-header-row">
          <SiteLink to="/" className="brand" aria-label="Ordinal home">
            <Wordmark />
          </SiteLink>
          <nav className="lp-nav" aria-label="Main">
            <a href="#players" onClick={onJumpClick}>Players</a>
            <a href="#organizers" onClick={onJumpClick}>Organizers</a>
            <DisplayMenu />
            {!signedIn && (
              <SiteLink to="/login" className="btn small ghost lp-signin">
                Sign in
              </SiteLink>
            )}
            <SiteLink to={APP} className="btn small primary">
              Open the app
            </SiteLink>
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        {deleted && (
          <p className="note lp-deleted" role="status">
            Your account has been deleted. Thanks for playing with Ordinal.
          </p>
        )}
        <section className="lp-hero">
          <div className="lp-wrap lp-hero-grid">
            <div className="lp-hero-copy">
              <p className="lp-eyebrow">Pickleball tournaments</p>
              <h1>Less waiting around. More pickleball.</h1>
              <p className="lp-lede">
                Ordinal runs the whole tournament: sign-ups, brackets, court calls and live scores. Players always know when and where they&apos;re
                playing, and directors get their Saturday back.
              </p>
              <div className="lp-ctas">
                <SiteLink to={FIND} className="btn primary lp-cta">
                  Find a tournament
                </SiteLink>
                <SiteLink to={HOST} className="btn lp-cta">
                  Host a tournament
                </SiteLink>
              </div>
              <p className="lp-fine">
                Free for players. <SiteLink to={DEMO}>Look around a live demo tournament</SiteLink>, no sign-up needed.
              </p>
            </div>
            <CourtCallPreview />
          </div>
        </section>

        <div className="lp-wrap">
          <OpenTournaments onLoaded={jumpToHash} />

          <section className="lp-section" id="players" aria-labelledby="lp-players">
            <p className="lp-eyebrow">For players</p>
            <h2 id="lp-players">Spend the day playing, not checking the board.</h2>
            <ul className="lp-features lp-features-4">
              {PLAYER_FEATURES.map((f) => (
                <li key={f.title} className="lp-feature">
                  <span className="lp-feature-icon" aria-hidden="true">
                    {f.icon}
                  </span>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </li>
              ))}
            </ul>
            <SiteLink to={FIND} className="btn primary">
              Browse tournaments
            </SiteLink>
          </section>

          <section className="lp-section" id="organizers" aria-labelledby="lp-organizers">
            <p className="lp-eyebrow">For organizers and clubs</p>
            <h2 id="lp-organizers">Everything the desk does, minus the clipboard.</h2>
            <ul className="lp-features lp-features-3">
              {DIRECTOR_FEATURES.map((f) => (
                <li key={f.title} className="lp-feature">
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </li>
              ))}
            </ul>
            <ol className="lp-steps" aria-label="How to host a tournament">
              {STEPS.map((s, i) => (
                <li key={s.title}>
                  <span className="lp-step-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div>
                    <h3>{s.title}</h3>
                    <p>{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="lp-ctas">
              <SiteLink to={HOST} className="btn primary">
                Host a tournament
              </SiteLink>
              <SiteLink to={DEMO} className="btn">
                Try the demo
              </SiteLink>
            </div>
          </section>

          <section className="lp-section lp-easy" aria-labelledby="lp-easy">
            <h2 id="lp-easy">Easy to read courtside</h2>
            <ul className="lp-easy-list">
              <li>
                <strong>Big text, one tap away.</strong> The Aa button makes everything larger.
              </li>
              <li>
                <strong>High contrast for bright sun.</strong> Readable on an outdoor court at noon.
              </li>
              <li>
                <strong>Works on any phone.</strong> Nothing to download; add it to your home screen if you like.
              </li>
            </ul>
          </section>
        </div>

        <section className="lp-final" aria-labelledby="lp-final">
          <div className="lp-wrap">
            <h2 id="lp-final">Ready for your next tournament?</h2>
            <div className="lp-ctas">
              <SiteLink to={APP} className="btn primary lp-cta">
                Open Ordinal
              </SiteLink>
              <SiteLink to={signedIn ? HOST : "/signup"} className="btn lp-cta">
                {signedIn ? "Start a club" : "Create a free account"}
              </SiteLink>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-row">
          <Wordmark />
          <nav aria-label="Footer">
            <SiteLink to={FIND}>Find events</SiteLink>
            <SiteLink to={APP}>My tournaments</SiteLink>
            <SiteLink to={HOST}>Host a tournament</SiteLink>
            <SiteLink to={DEMO}>Demo</SiteLink>
            <SiteLink to={signedIn ? "/account" : "/login"}>{signedIn ? "Account" : "Sign in"}</SiteLink>
          </nav>
          <nav aria-label="Legal" className="lp-legal">
            <SiteLink to="/terms">Terms</SiteLink>
            <SiteLink to="/privacy">Privacy</SiteLink>
            <SiteLink to="/text-terms">Text messages</SiteLink>
            <SiteLink to="/prize-rules">Prize divisions</SiteLink>
          </nav>
        </div>
      </footer>
    </div>
  );
}
