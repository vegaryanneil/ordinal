import { CountUp } from "../ui/CountUp";
import { cityState } from "../shared/address";
import { useEffect, useState } from "react";
import { Link as SiteLink } from "react-router-dom";
import { api, useSession } from "../session";
import { DEMO_TOURNAMENT_ID, type LandingTournament } from "../shared/api";
import { DIRECTOR_FEATURES, HOST_STEPS, ORS_FEATURE, PLAYER_FEATURES } from "../shared/seo";
import { DisplayMenu } from "../ui/display";
import { InstallButton } from "../ui/InstallButton";
import { LogoMark, Wordmark } from "../ui/Logo";
import { ProfilePicture, TierPill } from "../ui/OrsBorder";
import { CurrentRating } from "../ui/Ratings";
import { StatusPill } from "../ui/components";
import { MedalCounts } from "./ProfilePage";
import { tierFor } from "../shared/tiers";
import { jumpTo, onJumpClick } from "../ui/jump";
import "../landing.css";

// The front door for people who aren't signed in: what Ordinal is, and two ways in.
// Players go find a tournament; organizers apply, then host one.

const APP = "/tournaments";
const FIND = "/find";
const HOST = "/host"; // directors land on a new tournament, everyone else on the application
const APPLY = "/apply";
const DEMO = `/t/${DEMO_TOURNAMENT_ID}`;

/** Line icons for the organizer features: 24px, drawn in the current text color. */
function FeatureIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    courts: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M12 5v14M3 12h18" />
        <path d="M16.5 8.5l2 2-2 2" />
      </>
    ),
    bracket: <path d="M4 5h5v5H4M4 14h5v5H4M9 7.5h3v9H9M12 12h4M16 9h4v6h-4z" />,
    card: (
      <>
        <rect x="3" y="6" width="18" height="12" rx="2" />
        <path d="M3 10h18M7 15h4" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4l3 2" />
      </>
    ),
    check: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M8.5 12.5l2.5 2.5 4.5-5" />
      </>
    ),
    chart: <path d="M4 20h16M7 16v-5M12 16V7M17 16v-8" />,
    bell: <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" />,
    live: (
      <>
        <circle cx="12" cy="12" r="2" />
        <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" />
      </>
    ),
    partners: (
      <>
        <circle cx="9" cy="8" r="3" />
        <circle cx="17" cy="9.5" r="2.5" />
        <path d="M3.5 19a5.5 5.5 0 0 1 11 0M14.5 15.2A4.5 4.5 0 0 1 21 19" />
      </>
    ),
    medal: (
      <>
        <circle cx="12" cy="15" r="5" />
        <path d="M8.5 11.5L6 3h4l2 5 2-5h4l-2.5 8.5M12 13v4" />
      </>
    ),
    text: <path d="M4 18L8.5 6 13 18M5.6 14h5.8M15 18l3-7.5 3 7.5M15.8 16h4.4" />,
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
      </>
    ),
    phone: (
      <>
        <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
        <path d="M11 18.5h2" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

/** A small picture of courts calling matches on their own, for the featured organizer card. */
function CourtBoardPreview() {
  const rows = [
    { court: "Court 1", match: "Team A vs Team B", state: "On court", cls: "called" },
    { court: "Court 2", match: "Team C vs Team D", state: "On court", cls: "called" },
    { court: "Court 3", match: "Your team vs Team E", state: "On court", cls: "called" },
    { court: "Court 4", match: "Ready for the next match", state: "Free", cls: "" },
    { court: "Queue", match: "Team F vs Team G", state: "Up next", cls: "" },
  ];
  return (
    <div className="lp-org-board" aria-hidden="true">
      <div className="lp-org-board-head">
        <span>Courts</span>
      </div>
      {rows.map((r) => (
        <div key={r.court} className="lp-org-board-row">
          <strong>{r.court}</strong>
          <span className="lp-org-board-match">{r.match}</span>
          <span className={`lp-org-board-state ${r.cls}`.trim()}>{r.state}</span>
        </div>
      ))}
    </div>
  );
}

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
        <h2 id="lp-open">Open now. Save your spot.</h2>
        <SiteLink className="btn small ghost" to={FIND}>
          See every tournament
        </SiteLink>
      </div>
      <ul className="lp-open-list">
        {list.map((t) => (
          <li key={t.id}>
            <SiteLink to={`/t/${encodeURIComponent(t.id)}/register`} className="lp-open-card">
              <strong>{t.name}</strong>
              <span className="muted">{[t.dates || "Dates to be announced", t.venue, cityState(t.address)].filter(Boolean).join(" · ")}</span>
              <span className="lp-open-meta">
                {t.brackets ? `${t.brackets} bracket${t.brackets === 1 ? "" : "s"}` : "Divisions open"} · <CountUp value={t.players} /> signed up
              </span>
              <span className="lp-open-go">
                Register now <span aria-hidden>→</span>
              </span>
            </SiteLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A bracket narrowing to one winner, in thin parallel lines. Decoration only. */
function BracketLines({ className }: { className: string }) {
  return (
    <svg className={`lp-lines ${className}`} viewBox="0 0 640 240" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" focusable="false">
      {[8, 40, 72, 104, 136, 168, 200, 232].map((y, i) => {
        const a = 24 + Math.floor(i / 2) * 64; // each pair meets halfway between its two lines
        const b = 56 + Math.floor(i / 4) * 128;
        const slope = (from: number, to: number) => Math.abs(to - from); // 45 degrees
        return (
          <path
            key={y}
            pathLength={1}
            d={`M0 ${y}H120L${120 + slope(y, a)} ${a}H240L${240 + slope(a, b)} ${b}H380L${380 + slope(b, 120)} 120H640`}
          />
        );
      })}
    </svg>
  );
}

const PREVIEW_RATING = 4.125;

/** A finished team line, drawn like the app's match card. */
function PreviewScore({ name, games, other, won = false }: { name: string; games: number[]; other: number[]; won?: boolean }) {
  return (
    <div className={`slot${won ? " won" : ""}`}>
      <span className="slot-name">
        <span className="team-name">{name}</span>
      </span>
      <span className="slot-scores">
        {games.map((g, i) => (
          <span key={i} className={`score${g > other[i] ? " g-won" : ""}`}>
            {g}
          </span>
        ))}
      </span>
    </div>
  );
}

/** Two drawn-in-HTML phones, so the hero shows the product instead of describing it. */
function PhonePreview() {
  return (
    <figure
      className="lp-preview"
      aria-label="Two screens from the app: an alert sending your team to Court 3 above your match, and a player profile with its border, medals and rating"
    >
      <div className="lp-phone lp-phone-main" aria-hidden="true">
        <div className="lp-app-bar">
          <span className="lp-app-name">
            <LogoMark size={26} /> Your tournament
          </span>
          <span className="lp-app-tabs">
            <b>Home</b>
            <span>Brackets</span>
            <span>Courts</span>
          </span>
        </div>
        <div className="lp-app-body">
          <div className="lp-call">
            <span>You&apos;re up on</span>
            <strong>Court 3</strong>
            <span>Head to your court now.</span>
          </div>
          <div className="match">
            <div className="match-head">
              <span className="match-num">#12</span>
              <span className="muted">Final</span>
              <span className="spacer" />
              <StatusPill status="called" />
            </div>
            <div className="slot hl">
              <span className="slot-name">Your team</span>
            </div>
            <div className="slot">
              <span className="slot-name">Team B</span>
            </div>
          </div>
          <div className="match">
            <div className="match-head">
              <span className="match-num">#8</span>
              <span className="muted">Semifinal</span>
              <span className="spacer" />
              <StatusPill status="final" />
            </div>
            <PreviewScore name="Your team" games={[11, 9, 11]} other={[7, 11, 4]} won />
            <PreviewScore name="Team C" games={[7, 11, 4]} other={[11, 9, 11]} />
          </div>
        </div>
      </div>
      <div className="lp-phone lp-phone-side" aria-hidden="true">
        <div className="lp-app-bar">
          <span className="lp-app-name">
            <LogoMark size={26} /> Ordinal
          </span>
        </div>
        <div className="lp-app-body lp-app-profile">
          <ProfilePicture name="Your Name" tier={tierFor(PREVIEW_RATING)} />
          <strong className="lp-app-player">Your name</strong>
          <span className="lp-app-badges">
            <TierPill tier={tierFor(PREVIEW_RATING)} />
            <CurrentRating kind="doubles" tag={{ rating: PREVIEW_RATING, provisional: false }} />
          </span>
          <MedalCounts medals={{ gold: 2, silver: 1, bronze: 0, total: 3 }} size="sm" />
        </div>
      </div>
    </figure>
  );
}

// The drawn rating: placement matches as open dots, then the line from their average to PREVIEW_RATING.
const PLACED = [3.6, 3.95, 3.5, 4, 3.7];
const RATED = [3.75, 3.81, 3.78, 3.87, 3.94, 3.9, 3.86, 3.95, 4.02, 3.98, 4.06, 4.03, 4.09, PREVIEW_RATING];

/** A small ORS graph, drawn like the one on the ratings page. */
function OrsPreview() {
  const x = (i: number) => 8 + (i * 464) / (PLACED.length + RATED.length - 1);
  const y = (r: number) => 166 - ((r - 3.45) / 0.75) * 150;
  const line = RATED.map((r, i) => `${i ? "L" : "M"}${x(PLACED.length + i).toFixed(1)} ${y(r).toFixed(1)}`).join("");
  return (
    <div className="lp-ors-graph" aria-hidden="true">
      <div className="lp-ors-graph-head">
        <span>Your doubles ORS</span>
        <strong>{PREVIEW_RATING.toFixed(3)}</strong>
        <TierPill tier={tierFor(PREVIEW_RATING)} />
      </div>
      <svg viewBox="0 0 480 176" focusable="false">
        {[3.5, 3.75, 4].map((r) => (
          <path key={r} className="lp-ors-grid" d={`M0 ${y(r)}H480`} />
        ))}
        {PLACED.map((r, i) => (
          <circle key={i} className="lp-ors-placed" cx={x(i)} cy={y(r)} r="5" />
        ))}
        <path className="lp-ors-line" d={line} />
        <circle className="lp-ors-now" cx={x(PLACED.length + RATED.length - 1)} cy={y(PREVIEW_RATING)} r="7" />
      </svg>
      <div className="lp-ors-graph-foot">
        <span>First {PLACED.length} matches</span>
        <span>Now</span>
      </div>
    </div>
  );
}

const STEPS = HOST_STEPS;

/** A word whose letters each fill with drifting color under the pointer. Screen readers get the plain word. */
function LavaWord({ word }: { word: string }) {
  return (
    <span className="lp-lava">
      <span className="visually-hidden">{word}</span>
      <span aria-hidden="true">
        {[...word].map((l, i) => (
          <span key={i} className="lp-lava-letter" data-letter={l} style={{ ["--i" as string]: i }}>
            {l}
          </span>
        ))}
      </span>
    </span>
  );
}

export function LandingPage() {
  const { user, canCreate } = useSession();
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
            <a href="#organizers" onClick={onJumpClick}>Directors</a>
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
              <p className="lp-eyebrow">Pickleball tournament software</p>
              <h1>
                You run the tournament. <LavaWord word="Ordinal" /> runs the courts.
              </h1>
              <p className="lp-lede">
                Players remember a well-run tournament. Ordinal calls each match, alerts the players and keeps the scores live, so you can give them a
                day worth coming back for.
              </p>
              <div className="lp-hero-actions">
                <div className="lp-ctas">
                  {/* Guests get the application first; "Host a tournament" would open the same page for them. */}
                  {!canCreate && (
                    <SiteLink to={APPLY} className="btn primary lp-cta">
                      Apply now to be a director
                    </SiteLink>
                  )}
                  <SiteLink key={canCreate ? "main" : "second"} to={`${FIND}?type=tournaments`} className={`btn lp-cta${canCreate ? " primary" : ""}`}>
                    Find a tournament now
                  </SiteLink>
                  {canCreate && (
                    <SiteLink to={HOST} className="btn lp-cta">
                      Host a tournament now
                    </SiteLink>
                  )}
                </div>
                <div className="lp-fine">
                  <SiteLink className="btn small ghost" to={DEMO}>
                    See a live demo
                  </SiteLink>
                  <InstallButton className="btn small ghost" />
                </div>
              </div>
            </div>
            <PhonePreview />
          </div>
          <BracketLines className="lp-lines-hero" />
        </section>

        <div className="lp-wrap">
          <OpenTournaments onLoaded={jumpToHash} />

          <section className="lp-section" id="players" aria-labelledby="lp-players">
            <p className="lp-eyebrow">For players</p>
            <h2 id="lp-players">Always know when and where you play next.</h2>
            <ul className="lp-org-features lp-org-features-4">
              {PLAYER_FEATURES.map((f) => (
                <li key={f.title} className="lp-org-feature">
                  <span className="lp-org-icon" aria-hidden="true">
                    <FeatureIcon name={f.icon} />
                  </span>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                  <ul className="lp-org-tags" aria-label={`${f.title} highlights`}>
                    {f.tags.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
            <div className="lp-ors" role="group" aria-labelledby="lp-ors">
              <div className="lp-ors-intro">
                <p className="lp-eyebrow">Ordinal Rating System (ORS)</p>
                <h3 id="lp-ors">{ORS_FEATURE.title}</h3>
                <p>{ORS_FEATURE.body}</p>
              </div>
              <OrsPreview />
              <ul className="lp-ors-points">
                {ORS_FEATURE.points.map((p) => (
                  <li key={p.title}>
                    <h4>{p.title}</h4>
                    <p>{p.body}</p>
                  </li>
                ))}
              </ul>
            </div>
            <SiteLink to={`${FIND}?type=tournaments`} className="btn primary">
              Find your next tournament now
            </SiteLink>
          </section>

          <section className="lp-section" id="organizers" aria-labelledby="lp-organizers">
            <p className="lp-eyebrow">For directors and clubs</p>
            <h2 id="lp-organizers">Run a tournament your players will talk about.</h2>
            <ul className="lp-org-features">
              {DIRECTOR_FEATURES.map((f, i) => (
                <li key={f.title} className={`lp-org-feature${i === 0 ? " featured" : ""}`}>
                  <span className="lp-org-icon" aria-hidden="true">
                    <FeatureIcon name={f.icon} />
                  </span>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                  {i === 0 && <CourtBoardPreview />}
                  <ul className="lp-org-tags" aria-label={`${f.title} highlights`}>
                    {f.tags.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
            <ol className="lp-steps" aria-label="How to host a tournament">
              {STEPS.map((s, i) => (
                <li key={s.title}>
                  <span className="lp-step-num" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <div>
                    <h3>{s.title}</h3>
                    <p>{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="lp-ctas">
              <SiteLink to={canCreate ? HOST : APPLY} className="btn primary">
                {canCreate ? "Host a tournament now" : "Apply now to be a director"}
              </SiteLink>
              <SiteLink to={DEMO} className="btn">
                Try the demo
              </SiteLink>
            </div>
          </section>

          <section className="lp-section lp-easy" aria-labelledby="lp-easy">
            <h2 id="lp-easy">Easy for every player you invite</h2>
            <ul className="lp-org-features lp-easy-list">
              {[
                { icon: "text", title: "Big text, one tap away.", body: "Left your glasses in the car? The Aa button makes everything larger." },
                { icon: "sun", title: "High contrast for bright sun.", body: "Read your court number outdoors, even at noon." },
                { icon: "phone", title: "Nothing to download.", body: "It opens in any phone's browser. Add it to your home screen for one-tap access." },
              ].map((f) => (
                <li key={f.title} className="lp-org-feature">
                  <span className="lp-org-icon" aria-hidden="true">
                    <FeatureIcon name={f.icon} />
                  </span>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <section className="lp-final" aria-labelledby="lp-final">
          <div className="lp-final-panel">
            <BracketLines className="lp-lines-final" />
            <h2 id="lp-final">Your players are ready. Let&apos;s run a great one.</h2>
            <div className="lp-ctas">
              <SiteLink to={canCreate ? HOST : APPLY} className="btn primary lp-cta">
                {canCreate ? "Host a tournament now" : "Apply now to be a director"}
              </SiteLink>
              <SiteLink to={APP} className="btn lp-cta">
                Open the app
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
            <SiteLink to={APP}>My events</SiteLink>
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
