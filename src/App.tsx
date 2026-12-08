import { PromoPage } from "./pages/PromoPage";
import { cityState } from "./shared/address";
import { pickRating } from "./ui/Ratings";
import { useEffect, useMemo, useRef, useState } from "react";
import { createBrowserRouter, Link as SiteLink, Outlet, RouterProvider, ScrollRestoration, useLocation as useRRLocation, useParams } from "react-router-dom";
import { Link, Navigate, NavLink, TidContext, useLocation, useNavigate } from "./nav";
import { SessionProvider, useSession } from "./session";
import { StoreProvider, useStore } from "./store";
import { DEMO_TOURNAMENT_ID } from "./shared/api";
import { LogoMark, Wordmark } from "./ui/Logo";
import { NewTournamentPage, SiteAccountPage, TournamentsPage } from "./pages/TournamentsPage";
import { TournamentSettingsPage } from "./pages/TournamentSettingsPage";
import { AdminPage } from "./pages/AdminPage";
import { ROLE_LABELS } from "./shared/permissions";
import { AccountPage, DevMailPage, ForgotPasswordPage, LoginPage, ResetPasswordPage, SignupPage, VerifyEmailBanner, VerifyEmailPage } from "./pages/AuthPages";
import { HomePage } from "./pages/HomePage";
import { LandingPage } from "./pages/LandingPage";
import { FindPage } from "./pages/FindPage";
import { ProfilePage } from "./pages/ProfilePage";
import { onJumpClick } from "./ui/jump";
import { EventsPage } from "./pages/EventsPage";
import { EventPage } from "./pages/EventPage";
import { PlayerPage } from "./pages/PlayerPage";
import { FollowingPage } from "./pages/FollowingPage";
import { CourtsPage } from "./pages/CourtsPage";
import { DirectorPage } from "./pages/DirectorPage";
import { CheckInPage } from "./pages/CheckInPage";
import { SimulatorPage } from "./pages/SimulatorPage";
import { DashboardPage } from "./pages/DashboardPage";
import { NewEventPage } from "./pages/NewEventPage";
import { InvitePage, RegisterPage, TestPayPage } from "./pages/RegisterPage";
import { DirectorRegistrationPage } from "./pages/DirectorRegistrationPage";
import { ClubBadge, ClubJoinPage, ClubPage, NewClubPage, TestConnectPage } from "./pages/ClubPages";
import { DisplayMenu } from "./ui/display";

function GlobalSearch() {
  const { state, ratings } = useStore();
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
        return { key: p.id, label: p.name, hint: r ? `Player · ORS ${r.r.rating.toFixed(2)}` : "Player · NR", href: `/players/${p.id}` };
      });
    const events = state.events
      .filter((e) => e.name.toLowerCase().includes(needle))
      .slice(0, 4)
      .map((e) => ({ key: e.id, label: e.name, hint: e.formatLabel, href: `/events/${e.id}` }));
    return [...players, ...events];
  }, [q, state, ratings]);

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
        <Link to="/account" className="btn small ghost">
          {me.user.name.split(" ")[0]}
          {me.role && me.role !== "player" ? ` · ${me.role === "co_director" ? "Co-Director" : ROLE_LABELS[me.role]}` : ""}
        </Link>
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
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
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

/** Main tab bar. On narrow screens it scrolls sideways: keep the active tab in view and fade whichever edge has more tabs. */
function ScrollTabs({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const update = () => setEdges({ left: nav.scrollLeft > 2, right: nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2 });
    update();
    nav.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      nav.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  useEffect(() => {
    const nav = ref.current;
    const active = nav?.querySelector<HTMLElement>("a.active");
    if (!nav || !active) return;
    const { offsetLeft: l, offsetWidth: w } = active;
    if (l < nav.scrollLeft || l + w > nav.scrollLeft + nav.clientWidth) nav.scrollTo({ left: l - (nav.clientWidth - w) / 2, behavior: "smooth" });
  }, [pathname]);
  return (
    <nav ref={ref} className={`tabs${edges.left ? " fade-left" : ""}${edges.right ? " fade-right" : ""}`} aria-label="Main">
      {children}
    </nav>
  );
}

function TournamentLayout() {
  const { state, viewer, me } = useStore();
  const club = me.club;
  return (
    <div className="app">
      <header className={`topbar ${club ? "club-branded" : ""}`} style={club ? ({ "--club-color": club.color } as React.CSSProperties) : undefined}>
        <span className="row gap topbar-links">
          <SiteLink to="/tournaments" className="all-tournaments small">
            ‹ All tournaments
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
            {viewer.role === "director" && <NavLink to="/director">Director</NavLink>}
          </ScrollTabs>
          <GlobalSearch />
        </div>
      </header>
      <main className="content" id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}

/** Header for pages that aren't inside one tournament. */
function SiteLayout() {
  const { user, siteRole } = useSession();
  const location = useRRLocation();
  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-row">
          <SiteLink to="/" className="brand" aria-label="Ordinal home">
            <Wordmark />
          </SiteLink>
          <div className="account">
            <SiteLink to="/tournaments" className="btn small ghost" aria-current={location.pathname === "/tournaments" ? "page" : undefined}>
              Tournaments
            </SiteLink>
            <SiteLink to="/find" className="btn small ghost" aria-current={location.pathname === "/find" ? "page" : undefined}>
              Find events
            </SiteLink>
            <DisplayMenu />
            {siteRole === "owner" && (
              <SiteLink to="/admin" className="btn small ghost">
                Users &amp; roles
              </SiteLink>
            )}
            {user ? (
              <SiteLink to="/account" className="btn small ghost">
                {user.name.split(" ")[0]}
              </SiteLink>
            ) : user === null && !["/login", "/signup", "/forgot"].includes(location.pathname) ? (
              <SiteLink to="/login" state={{ from: location.pathname + location.search }} className="btn small primary">
                Sign in
              </SiteLink>
            ) : null}
          </div>
        </div>
      </header>
      <main className="content" id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}

/** Wraps every page: toasts and scroll restoration. */
function Shell() {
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
    </>
  );
}

/** /t/:tid/... : loads that tournament and gives its pages short paths (see nav.tsx). */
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
                    <h1>Tournament not found</h1>
                    <p>It may have been deleted, or the link is wrong.</p>
                  </>
                ) : (
                  <p>{message}</p>
                )}
                <p>
                  <SiteLink to="/tournaments">See all tournaments</SiteLink>
                </p>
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
  if (user === undefined) return null; // still checking; avoids a flash of the sign-in page
  if (!user && !guest) return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash, gated: true }} />;
  return <>{children ?? <Outlet />}</>;
}

/** "/": the landing page, for everyone (the Ordinal logo links here). */
function Home() {
  return <LandingPage />;
}

/** Links from before there were several tournaments point at the demo. */
function LegacyRedirect() {
  const l = useRRLocation();
  return <Navigate to={`/t/${DEMO_TOURNAMENT_ID}${l.pathname}${l.search}${l.hash}`} replace />;
}

const notFound = (
  <p className="empty">
    Page not found. <Link to="/">Go home</Link>
  </p>
);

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
          { path: "/forgot", element: <ForgotPasswordPage /> },
          { path: "/reset/:token", element: <ResetPasswordPage /> },
          { path: "/verify/:token", element: <VerifyEmailPage /> },
          { path: "/dev/mail", element: <DevMailPage /> },
          { path: "/invite/:token", element: <InvitePage /> },
          { path: "/clubs/join/:token", element: <ClubJoinPage /> },
          {
            element: <RequireAccount />,
            children: [
              { path: "/tournaments", element: <TournamentsPage /> },
              { path: "/find", element: <FindPage /> },
              { path: "/u/:id", element: <ProfilePage /> },
              { path: "/new", element: <NewTournamentPage /> },
              { path: "/account", element: <SiteAccountPage /> },
              { path: "/admin", element: <AdminPage /> },
              { path: "/clubs/new", element: <NewClubPage /> },
              { path: "/clubs/:slug", element: <ClubPage /> },
              { path: "/pay/test/connect/:slug", element: <TestConnectPage /> },
              { path: "/pay/test/:orderId", element: <TestPayPage /> },
              ...["/events/*", "/players/*", "/following", "/courts", "/director/*", "/register"].map((path) => ({ path, element: <LegacyRedirect /> })),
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
          { path: "director", element: <DirectorPage /> },
          { path: "director/new-event", element: <NewEventPage /> },
          { path: "director/check-in", element: <CheckInPage /> },
          { path: "director/simulator", element: <SimulatorPage /> },
          { path: "director/dashboard", element: <DashboardPage /> },
          { path: "director/registration", element: <DirectorRegistrationPage /> },
          { path: "director/settings", element: <TournamentSettingsPage /> },
          { path: "director/promo", element: <PromoPage /> },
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
