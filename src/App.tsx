import { ScrollTabs } from "./ui/ScrollTabs";
import { DirectorNav } from "./ui/DirectorNav";
import { DrawBracketsPage } from "./pages/DrawBracketsPage";
import { Loading } from "./ui/Loading";
import { PromoPage } from "./pages/PromoPage";
import { CreateEventPage, NewLeagueRedirect } from "./pages/CreateEventPage";
import { LeagueJoinPage, LeaguePage } from "./pages/LeaguePages";
import { LeaguePromoPage } from "./pages/LeaguePromoPage";
import { LegalLinks, PrivacyPage, PrizeRulesPage, TermsPage, TextTermsPage } from "./pages/LegalPages";
import { cityState } from "./shared/address";
import { pickRating } from "./ui/Ratings";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createBrowserRouter, Link as SiteLink, Outlet, RouterProvider, ScrollRestoration, useLocation as useRRLocation, useParams } from "react-router-dom";
import { Link, Navigate, NavLink, TidContext, useLocation, useNavigate, useTid } from "./nav";
import { SessionProvider, useSession } from "./session";
import { StoreProvider, useStore } from "./store";
import { DEMO_TOURNAMENT_ID } from "./shared/api";
import { useAddressTitle, useTitle, useTitleWithin } from "./title";

// Long reading pages load as their own files rather than in everyone's app bundle.
const AboutOrsPage = lazy(() => import("./pages/AboutOrsPage").then((m) => ({ default: m.AboutOrsPage })));
const DirectorGuidePage = lazy(() => import("./pages/DirectorGuidePage").then((m) => ({ default: m.DirectorGuidePage })));
import { LogoMark, Wordmark } from "./ui/Logo";
import { SiteAccountPage, TournamentsPage } from "./pages/TournamentsPage";
import { TournamentSettingsPage } from "./pages/TournamentSettingsPage";
import { AdminPage } from "./pages/AdminPage";
import { ApplyPage } from "./pages/ApplyPage";
import { ROLE_LABELS } from "./shared/permissions";
import { AccountPage, DevMailPage, ForgotPasswordPage, LoginPage, ResetPasswordPage, SignupPage, UnsubscribePage, VerifyEmailBanner, VerifyEmailPage } from "./pages/AuthPages";
import { HomePage } from "./pages/HomePage";
import { LandingPage } from "./pages/LandingPage";
import { FindPage } from "./pages/FindPage";
import { FindPlayersPage } from "./pages/FindPlayersPage";
import { ProfilePage } from "./pages/ProfilePage";
import { OrsPage } from "./pages/OrsPage";
import { OrsSimulatorPage } from "./pages/OrsSimulatorPage";
import { onJumpClick, prefersReducedMotion } from "./ui/jump";
import { EventsPage } from "./pages/EventsPage";
import { EventPage } from "./pages/EventPage";
import { PlayerPage } from "./pages/PlayerPage";
import { FollowingPage } from "./pages/FollowingPage";
import { CourtsPage } from "./pages/CourtsPage";
import { DirectorPage } from "./pages/DirectorPage";
import { CheckInPage } from "./pages/CheckInPage";
import { StartTimesPage } from "./pages/StartTimesPage";
import { SimulatorPage } from "./pages/SimulatorPage";
import { DashboardPage } from "./pages/DashboardPage";
import { NewEventPage } from "./pages/NewEventPage";
import { InvitePage, RegisterPage, TestPayPage } from "./pages/RegisterPage";
import { DirectorRegistrationPage } from "./pages/DirectorRegistrationPage";
import { ClubBadge, ClubJoinPage, ClubPage, NewClubPage, TestConnectPage } from "./pages/ClubPages";
import { DisplayMenu } from "./ui/display";
import { profilePath } from "./ui/PlayerLink";

function GlobalSearch() {
  const { state, ratings, accounts } = useStore();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return [];
    const players = Object.values(state.players)
      .filter((p) => p.name.toLowerCase().includes(needle))
      .slice(0, 6)
      .map((p) => {
        const r = pickRating(ratings[p.id]);
        return { key: p.id, label: p.name, hint: r ? `Player · ORS ${r.r.rating.toFixed(2)}` : "Player · NR", href: accounts?.[p.id] ? profilePath(accounts[p.id].userId) : `/players/${p.id}` };
      });
    const events = state.events
      .filter((e) => e.name.toLowerCase().includes(needle))
      .slice(0, 4)
      .map((e) => ({ key: e.id, label: e.name, hint: e.formatLabel, href: `/events/${e.id}` }));
    return [...players, ...events];
  }, [q, state, ratings, accounts]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    setQ("");
    navigate(href);
  };

  return (
    <div className="search" ref={box}>
      <input
        type="search"
        placeholder="Find a player or bracket"
        aria-label="Find a player or bracket"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, results.length - 1));
          if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          if (e.key === "Enter" && results[active]) go(results[active].href);
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && q && (
        <ul className="search-results" role="listbox">
          {results.length === 0 && <li className="muted">No players or brackets match “{q}”</li>}
          {results.map((r, i) => (
            <li key={r.key} role="option" aria-selected={i === active}>
              <button type="button" className={i === active ? "active" : ""} onMouseEnter={() => setActive(i)} onClick={() => go(r.href)}>
                <span>{r.label}</span>
                <span className="muted small">{r.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AccountMenu() {
  const { me, connected } = useStore();
  const tid = useTid();
  const location = useLocation();
  return (
    <div className="account">
      <span
        className={`live-dot ${connected ? "on" : ""}`}
        role="img"
        title={connected ? "Live updates connected" : "Reconnecting…"}
        aria-label={connected ? "Live updates connected" : "Reconnecting"}
      />
      <DisplayMenu />
      {me.user ? (
        // Your name opens your player profile; its Account button comes back to this tournament's account page (claim codes, your role here).
        <SiteLink to="/u/me" state={{ accountPath: tid ? `/t/${encodeURIComponent(tid)}/account` : "/account" }} className="btn small ghost" title="Your player profile">
          {me.user.name.split(" ")[0]}
          {me.role && me.role !== "player" ? ` · ${me.role === "co_director" ? "Co-Director" : me.roles.includes("checkin_desk") && me.roles.includes("scorekeeper") ? "Staff" : ROLE_LABELS[me.role]}` : ""}
        </SiteLink>
      ) : (
        <Link to="/login" state={{ from: location.pathname + location.search }} className="btn small primary">
          Sign in
        </Link>
      )}
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useSession();
  const stack = useRef<HTMLDivElement>(null);
  const places = useRef(new Map<Element, number>());
  // When a message arrives or goes, the others slide to their new place instead of jumping.
  useLayoutEffect(() => {
    const box = stack.current;
    if (!box) return;
    const next = new Map<Element, number>();
    const reduce = prefersReducedMotion();
    for (const el of box.children as HTMLCollectionOf<HTMLElement>) {
      const place = el.offsetTop - box.offsetHeight; // the stack is pinned to the bottom of the screen
      next.set(el, place);
      const was = places.current.get(el);
      if (was === undefined || was === place || reduce) continue;
      const midSlide = parseFloat(getComputedStyle(el).translate.split(" ")[1] ?? "0") || 0;
      el.animate([{ translate: `0 ${was - place + midSlide}px` }, { translate: "0 0" }], { duration: 400, easing: "ease" });
    }
    places.current = next;
  }, [toasts]);
  return (
    <div ref={stack} className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.leaving ? "leaving" : ""}`}>
          {t.href ? (
            <SiteLink to={t.href} onClick={() => dismissToast(t.id)}>
              {t.text}
            </SiteLink>
          ) : (
            <span>{t.text}</span>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

function TournamentLayout() {
  const { state, can, me, demo } = useStore();
  useTitleWithin(state.name);
  const club = me.club;
  const staff = can("checkin") || can("scores.any");
  // Director pages, plus the two they send you to: courts, and a bracket you just drew.
  const page = useLocation().pathname.split("/").slice(3);
  const directing = staff && (page[0] === "director" ? page.length > 1 : page[0] === "courts" || (page[0] === "events" && !!page[1] && can("brackets.create")));
  return (
    <div className="app">
      <header className={`topbar ${club ? "club-branded" : ""}`} style={club ? ({ "--club-color": club.color } as React.CSSProperties) : undefined}>
        <span className="row gap topbar-links">
          <SiteLink to="/tournaments" className="all-tournaments small">
            ‹ My events
          </SiteLink>
          {club && (
            <SiteLink to={`/clubs/${club.slug}`} className="club-host small">
              <ClubBadge club={club} size={20} />
              Hosted by {club.name}
            </SiteLink>
          )}
        </span>
        <div className="topbar-row">
          <Link to="/" className="brand">
            <LogoMark size={32} />
            <span>
              <strong>{state.name}</strong>
              <span className="muted small brand-sub">
                {[state.venue, cityState(state.address), state.dates].filter(Boolean).join(" · ")}
              </span>
            </span>
          </Link>
          <AccountMenu />
        </div>
        <div className="topbar-row">
          <ScrollTabs>
            <NavLink to="/" end>
              Home
            </NavLink>
            <NavLink to="/events">Brackets</NavLink>
            <NavLink to="/following">Following</NavLink>
            <NavLink to="/courts">Courts</NavLink>
            <NavLink to="/register">Register</NavLink>
            {staff && <NavLink to="/director">{can("brackets.create") ? "Director" : "Game day"}</NavLink>}
          </ScrollTabs>
          <GlobalSearch />
        </div>
      </header>
      <main className="content" id="main" tabIndex={-1}>
        {demo && (
          <p className="note demo-note" role="note">
            <strong>Demo event.</strong> The players, scores and fees here are made up.
          </p>
        )}
        {directing && <DirectorNav />}
        <Outlet />
      </main>
      <footer className="site-footer">
        <LegalLinks />
      </footer>
    </div>
  );
}

/** Phone-only menu button for the site header: holds the links that don't fit on one row. */
function SiteMenu({ owner, guide, applications }: { owner: boolean; guide: boolean; applications: number }) {
  const [open, setOpen] = useState(false);
  const location = useRRLocation();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("a")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);
  const current = (p: string) => (location.pathname === p ? "page" : undefined);
  return (
    <div className="site-menu">
      <button ref={button} type="button" className="btn small ghost site-menu-button" aria-expanded={open} aria-controls="site-menu" aria-label="Menu" onClick={() => setOpen((v) => !v)}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
          {open ? (
            <path d="M4 4l10 10M14 4L4 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          ) : (
            <path d="M3 5h12M3 9h12M3 13h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          )}
        </svg>
      </button>
      <div ref={panel} id="site-menu" className="site-menu-panel" hidden={!open}>
        <SiteLink to="/tournaments" aria-current={current("/tournaments")}>
          My events
        </SiteLink>
        <SiteLink to="/find" aria-current={current("/find")}>
          Find events
        </SiteLink>
        <SiteLink to="/players" aria-current={current("/players")}>
          Find players
        </SiteLink>
        {guide && (
          <SiteLink to="/guide" aria-current={current("/guide")}>
            Director guide
          </SiteLink>
        )}
        {owner && (
          <SiteLink to="/admin" aria-current={current("/admin")}>
            Site admin{applications > 0 && ` (${applications} new)`}
          </SiteLink>
        )}
      </div>
    </div>
  );
}

/** Header for pages that aren't inside one tournament. */
function SiteLayout() {
  const { user, siteRole, runsEvents, pendingApplications, photosWaiting } = useSession();
  const toAnswer = pendingApplications + photosWaiting;
  const location = useRRLocation();
  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-row">
          <SiteLink to="/" className="brand" aria-label="Ordinal home">
            <Wordmark />
          </SiteLink>
          <div className="account site-account">
            <nav className="site-links" aria-label="Site">
              <SiteLink to="/tournaments" className="btn small ghost" aria-current={location.pathname === "/tournaments" ? "page" : undefined}>
                My events
              </SiteLink>
              <SiteLink to="/find" className="btn small ghost" aria-current={location.pathname === "/find" ? "page" : undefined}>
                Find events
              </SiteLink>
              <SiteLink to="/players" className="btn small ghost" aria-current={location.pathname === "/players" ? "page" : undefined}>
                Find players
              </SiteLink>
              {user && runsEvents && (
                <SiteLink to="/guide" className="btn small ghost" aria-current={location.pathname === "/guide" ? "page" : undefined}>
                  Director guide
                </SiteLink>
              )}
              {siteRole === "owner" && (
                <SiteLink to="/admin" className="btn small ghost">
                  Site admin{toAnswer > 0 && ` (${toAnswer} new)`}
                </SiteLink>
              )}
            </nav>
            <DisplayMenu />
            {user ? (
              <SiteLink to="/u/me" className="btn small ghost site-user" title="Your player profile">
                {user.name.split(" ")[0]}
              </SiteLink>
            ) : user === null && !["/login", "/signup", "/forgot"].includes(location.pathname) ? (
              <SiteLink to="/login" state={{ from: location.pathname + location.search }} className="btn small primary">
                Sign in
              </SiteLink>
            ) : null}
            <SiteMenu owner={siteRole === "owner"} guide={!!user && runsEvents} applications={toAnswer} />
          </div>
        </div>
      </header>
      <main className="content" id="main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="site-footer">
        <LegalLinks />
      </footer>
    </div>
  );
}

/** Wraps every page: toasts and scroll restoration. */
function Shell() {
  // Keep the tab title right as you move around (the server sets it for the first page).
  useAddressTitle(useRRLocation().pathname);
  return (
    <>
      <a className="skip-link" href="#main" onClick={onJumpClick}>
        Skip to main content
      </a>
      <VerifyEmailBanner />
      <Outlet />
      <Toasts />
      {/* Restores scroll position on Back, so returning to a list lands where you left it. */}
      <ScrollRestoration />
      <HeaderClearance />
    </>
  );
}

/**
 * WCAG 2.4.11: the sticky header must never cover the focused control. The page
 * keeps scrolled-to items (focus, #anchors) clear of the header's current height,
 * which differs by page and grows when the header wraps on a phone.
 */
function HeaderClearance() {
  const { pathname } = useRRLocation();
  useEffect(() => {
    const root = document.documentElement;
    let watched: HTMLElement | null = null;
    const ro = new ResizeObserver(() => {
      if (watched) root.style.scrollPaddingTop = `${Math.ceil(watched.getBoundingClientRect().height) + 12}px`;
    });
    // Tournament pages draw their header once the tournament has loaded, so look again when the page changes.
    const find = () => {
      const header = document.querySelector<HTMLElement>(".topbar, .lp-header");
      if (header === watched) return;
      if (watched) ro.unobserve(watched);
      watched = header;
      if (header) ro.observe(header);
      else root.style.scrollPaddingTop = "";
    };
    find();
    const mo = new MutationObserver(find);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      ro.disconnect();
    };
  }, [pathname]);
  return null;
}

/** /t/:tid/... : loads that tournament and gives its pages short paths (see nav.tsx). */
const NotFoundTitle = () => {
  useTitle("Tournament not found");
  return null;
};

function TournamentRoot() {
  const { tid = "" } = useParams();
  return (
    <TidContext.Provider value={tid}>
      <StoreProvider
        key={tid}
        tid={tid}
        fallback={(status, message) => (
          <div className="app">
            <main className="content" id="main" tabIndex={-1}>
              <div className="empty">
                {status === "notFound" ? (
                  <>
                    <NotFoundTitle />
                    <h1>Tournament not found</h1>
                    <p>It may have been deleted, or the link is wrong.</p>
                  </>
                ) : status === "loading" ? (
                  <Loading label="Getting the tournament ready…" />
                ) : (
                  <p>{message}</p>
                )}
                {status !== "loading" && (
                  <p>
                    <SiteLink className="btn small ghost" to="/find?type=tournaments">
                      Find a tournament
                    </SiteLink>
                  </p>
                )}
              </div>
            </main>
          </div>
        )}
      >
        <TournamentLayout />
      </StoreProvider>
    </TidContext.Provider>
  );
}

/**
 * The app is for people with accounts, or who chose "Continue as a guest" on the
 * sign-in page. Everyone else is sent to sign in, then brought back here.
 */
function RequireAccount({ children }: { children?: React.ReactNode }) {
  const { user, guest } = useSession();
  const location = useRRLocation();
  if (user === undefined) return <Loading />; // still checking; avoids a flash of the sign-in page
  if (!user && !guest) return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash, gated: true }} />;
  return <>{children ?? <Outlet />}</>;
}

/** "/": the landing page, for everyone (the Ordinal logo links here). */
function Home() {
  return <LandingPage />;
}

/** "Host a tournament": directors go straight to a new one, everyone else applies first. */
function HostRedirect() {
  const { user, canCreate } = useSession();
  if (user === undefined) return <Loading />;
  return <Navigate to={canCreate ? "/new?type=tournament" : "/apply"} replace />;
}

/** Links from before there were several tournaments point at the demo. */
function LegacyRedirect() {
  const l = useRRLocation();
  return <Navigate to={`/t/${DEMO_TOURNAMENT_ID}${l.pathname}${l.search}${l.hash}`} replace />;
}

const NotFound = () => {
  useTitle("Page not found");
  return (
    <div className="empty">
      <p>Page not found.</p>
      <Link className="btn small ghost" to="/">
        Go home
      </Link>
    </div>
  );
};
const notFound = <NotFound />;

/**
 * Director pages: this tournament's directors only. Check-in and scorekeeping helpers get just their Game day page
 * and Check-in. To anyone else these pages don't exist; signed-out visitors sign in first.
 */
function StaffOnly() {
  const { can, roleKnown } = useStore();
  const { user } = useSession();
  const location = useRRLocation();
  const helperPage = /\/director(\/check-in)?\/?$/.test(location.pathname);
  if (can("brackets.create") || (helperPage && (can("checkin") || can("scores.any")))) return <Outlet />;
  if (!roleKnown) return <Loading />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash, gated: true }} />;
  return <NotFound />;
}

const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: "/", element: <Home /> },
      {
        element: <SiteLayout />,
        children: [
          { path: "/login", element: <LoginPage /> },
          { path: "/signup", element: <SignupPage /> },
          // Open to everyone: new people make their account on the application itself.
          { path: "/apply", element: <ApplyPage /> },
          { path: "/host", element: <HostRedirect /> },
          { path: "/forgot", element: <ForgotPasswordPage /> },
          { path: "/reset/:token", element: <ResetPasswordPage /> },
          { path: "/verify/:token", element: <VerifyEmailPage /> },
          { path: "/unsubscribe/:token", element: <UnsubscribePage /> },
          { path: "/dev/mail", element: <DevMailPage /> },
          { path: "/invite/:token", element: <InvitePage /> },
          { path: "/clubs/join/:token", element: <ClubJoinPage /> },
          // Legal pages are open to everyone, signed in or not.
          { path: "/terms", element: <TermsPage /> },
          { path: "/privacy", element: <PrivacyPage /> },
          { path: "/text-terms", element: <TextTermsPage /> },
          { path: "/prize-rules", element: <PrizeRulesPage /> },
          // How ratings work, also open to everyone.
          {
            path: "/ors",
            element: (
              <Suspense fallback={<Loading />}>
                <AboutOrsPage />
              </Suspense>
            ),
          },
          {
            element: <RequireAccount />,
            children: [
              { path: "/tournaments", element: <TournamentsPage /> },
              { path: "/find", element: <FindPage /> },
              { path: "/players", element: <FindPlayersPage /> },
              // Leagues used to have their own page.
              { path: "/leagues", element: <Navigate to="/find?type=leagues" replace /> },
              { path: "/leagues/new", element: <NewLeagueRedirect /> },
              { path: "/leagues/join/:code", element: <LeagueJoinPage /> },
              { path: "/leagues/:id", element: <LeaguePage /> },
              { path: "/leagues/:id/promo", element: <LeaguePromoPage /> },
              { path: "/u/:id", element: <ProfilePage /> },
              { path: "/ratings", element: <OrsPage /> },
              { path: "/ratings/simulator", element: <OrsSimulatorPage /> },
              { path: "/new", element: <CreateEventPage /> },
              { path: "/account", element: <SiteAccountPage /> },
              {
                path: "/guide",
                element: (
                  <Suspense fallback={<Loading />}>
                    <DirectorGuidePage />
                  </Suspense>
                ),
              },
              { path: "/admin", element: <AdminPage /> },
              { path: "/clubs/new", element: <NewClubPage /> },
              { path: "/clubs/:slug", element: <ClubPage /> },
              { path: "/pay/test/connect/:slug", element: <TestConnectPage /> },
              { path: "/pay/test/:orderId", element: <TestPayPage /> },
              ...["/events/*", "/players/:playerId", "/following", "/courts", "/director/*", "/register"].map((path) => ({ path, element: <LegacyRedirect /> })),
            ],
          },
          { path: "*", element: notFound },
        ],
      },
      {
        path: "/t/:tid",
        element: (
          <RequireAccount>
            <TournamentRoot />
          </RequireAccount>
        ),
        children: [
          { index: true, element: <HomePage /> },
          { path: "events", element: <EventsPage /> },
          { path: "events/:eventId", element: <EventPage /> },
          { path: "players/:playerId", element: <PlayerPage /> },
          { path: "following", element: <FollowingPage /> },
          { path: "courts", element: <CourtsPage /> },
          {
            element: <StaffOnly />,
            children: [
              { path: "director", element: <DirectorPage /> },
              { path: "director/new-event", element: <NewEventPage /> },
              { path: "director/check-in", element: <CheckInPage /> },
              { path: "director/draw", element: <DrawBracketsPage /> },
              { path: "director/start-times", element: <StartTimesPage /> },
              { path: "director/simulator", element: <SimulatorPage /> },
              { path: "director/dashboard", element: <DashboardPage /> },
              { path: "director/registration", element: <DirectorRegistrationPage /> },
              { path: "director/settings", element: <TournamentSettingsPage /> },
              { path: "director/promo", element: <PromoPage /> },
            ],
          },
          { path: "register", element: <RegisterPage /> },
          { path: "account", element: <AccountPage /> },
          { path: "*", element: notFound },
        ],
      },
    ],
  },
]);

export default function App() {
  return (
    <SessionProvider>
      <RouterProvider router={router} />
    </SessionProvider>
  );
}
