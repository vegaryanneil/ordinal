import { SelfCheckInButton, useSelfCheckIns } from "../ui/SelfCheckIn";
import { Loading } from "../ui/Loading";
import { US_STATES, cityState, emptyAddress, type Address } from "../shared/address";
import { useEffect, useState, type ReactNode } from "react";
import { STANDARD_BRACKETS } from "../shared/standardBrackets";
import { fileUrl, isImage } from "../shared/media";
import { Link, useLocation, useNavigate, useSearchParams } from "../nav";
import { api, useSession } from "../session";
import type { BracketSignup, TournamentInput, TournamentSummary } from "../shared/api";
import { canCreateTournaments, SITE_ROLE_LABELS } from "../shared/permissions";
import { ClubChip, MyClubsCard } from "./ClubPages";
import type { TournamentTiming } from "../shared/dates";
import { TIME_ZONES, zoneForAddress } from "../shared/timezones";
import { myTournamentSections, sectionTournaments, type Section } from "../shared/sections";
import { followedTournamentIds } from "../store";
import { MatchNotificationsCard } from "../ui/Notifications";
import { DeleteAccountCard } from "../ui/DeleteAccount";
import { MyLeagues } from "./LeaguePages";
import { MyRatingsCard, NameList } from "../ui/Ratings";

// Site-wide pages: My events (with your leagues under them), the tournament card (also used by Find events and club pages), and creating a new one.

export function useTournaments() {
  const { user } = useSession();
  const [list, setList] = useState<TournamentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<TournamentSummary[]>("GET", "/api/tournaments").then(
      ({ status, data }) => (status === 200 && Array.isArray(data) ? setList(data) : setError("Couldn't load tournaments.")),
      () => setError("Can't reach the server."),
    );
  }, [user?.id]); // roles change when you sign in or out
  return { list, error };
}

const ROLE_LABEL = { director: "Tournament Director", co_director: "Co-Director", checkin_desk: "Check-in Desk", scorekeeper: "Scorekeeper", player: "Playing" } as const;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const SIGNUP_STATUS = { drawn: null, open: "Registering", closed: "Registration closed" } as const;

/** One bracket: its count (teams for doubles, players for singles), expanding to the names. */
function BracketSignupRow({ b }: { b: BracketSignup }) {
  const doubles = b.teamSize > 1;
  const teams = b.teams;
  const status = SIGNUP_STATUS[b.status];
  return (
    <li>
      <details className="bracket-signup">
        <summary>
          <span>
            {b.name}
            {status && <span className="muted small"> · {status}</span>}
          </span>
          <strong>{doubles ? plural(b.teamCount, "team") : plural(b.players, "player")}</strong>
        </summary>
        {!teams ? (
          <Loading inline label="Getting names…" />
        ) : teams.length === 0 ? (
          <p className="muted small">Nobody has signed up yet.</p>
        ) : (
          <ol className="bracket-names">
            {teams.map((t, i) => (
              <li key={i}>
                {t.names.length ? <NameList names={t.names} people={t.people} ratings={t.ratings} sep=" & " kind={doubles ? "doubles" : "singles"} /> : "Player"}
                {t.needsPartner && <span className="muted"> & partner TBD</span>}
              </li>
            ))}
          </ol>
        )}
      </details>
    </li>
  );
}

const TIMING: Record<TournamentTiming, { label: string; cls: string } | null> = {
  in_progress: { label: "In progress", cls: "pill-ev-live" },
  upcoming: { label: "Upcoming", cls: "pill-ready" },
  completed: { label: "Completed", cls: "pill-ev-done" },
  unscheduled: null,
};

/**
 * The top of a tournament's card: its flyer when it has an image one (shown whole,
 * over a blurred copy so any shape fills the frame), otherwise a cover in the
 * club's colour with the tournament's name.
 */
function CardCover({ t }: { t: TournamentSummary }) {
  const image = t.flyer && isImage(t.flyer.mime) ? fileUrl(t.flyer.id) : null;
  if (image)
    return (
      <span className="t-card-cover">
        <img className="t-card-backdrop" src={image} alt="" loading="lazy" />
        <img className="t-card-flyer" src={image} alt="" loading="lazy" />
      </span>
    );
  return (
    <span className="t-card-cover t-card-plain" style={{ "--cover": t.club?.color ?? "var(--brand)" } as React.CSSProperties}>
      <span className="t-card-plain-name">{t.name}</span>
      {t.flyer && <span className="t-card-pdf">PDF flyer</span>}
    </span>
  );
}

/** The names behind a card's bracket counts, fetched the first time the list is opened. */
function useSignups(tid: string, counts: BracketSignup[]) {
  const [named, setNamed] = useState<BracketSignup[] | null>(null);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!asked) return;
    let live = true;
    api<{ brackets: BracketSignup[] }>("GET", `/api/tournaments/${encodeURIComponent(tid)}/signups`).then(
      ({ status, data }) => live && status === 200 && setNamed(data.brackets),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [asked, tid]);
  return { brackets: named ?? counts, load: () => setAsked(true) };
}

/** One tournament's card. `extra` adds a block under the counts (Find events puts the divisions and fees there). */
export function TournamentCard({ t, timing, following, extra }: { t: TournamentSummary; timing: TournamentTiming; following?: boolean; extra?: ReactNode }) {
  const { brackets, load } = useSignups(t.id, t.bracketSignups ?? []);
  const tag = TIMING[timing];
  const path = `/t/${encodeURIComponent(t.id)}`;
  const registering = t.registrationOpen && timing !== "completed";
  return (
    <li className="card t-card">
      {/* The cover repeats the title link for mouse and touch; keyboards and screen readers use the title. */}
      <Link to={path} className="t-card-cover-link" tabIndex={-1} aria-hidden="true">
        <CardCover t={t} />
      </Link>
      <div className="t-card-body">
        <h3 className="t-card-title">
          <Link to={path}>{t.name}</Link>
        </h3>
        <p className="t-card-when">{t.dates || "Dates not set"}</p>
        <p className="muted small t-card-where">{[cityState(t.address), t.venue].filter(Boolean).join(" · ") || "Location not set"}</p>
        {t.club && <ClubChip club={t.club} />}
        <span className="row tournament-tags">
          {tag && <span className={`pill ${tag.cls}`}>{tag.label}</span>}
          {t.role ? (
            <span className="pill">{t.role === "player" && timing === "completed" ? "Played" : ROLE_LABEL[t.role]}</span>
          ) : (
            t.entered && <span className="pill">{timing === "completed" ? "Played" : "Registered"}</span>
          )}
          {following && !t.role && !t.entered && <span className="pill">Following</span>}
          {t.isDemo && <span className="pill">Demo</span>}
          {registering && <span className="pill pill-reg-open">Registration open</span>}
        </span>
        <p className="muted small t-card-counts">
          <strong>{plural(t.players, "player")}</strong> {timing === "completed" ? "played" : "signed up"} · {plural(t.brackets, "bracket")} · {plural(t.courts, "court")}
        </p>
        {extra}
        {brackets.length > 0 && (
          <details className="bracket-signups" onToggle={(e) => e.currentTarget.open && load()}>
            <summary>Players by bracket ({brackets.length})</summary>
            <ul>
              {brackets.map((b) => (
                <BracketSignupRow key={b.id} b={b} />
              ))}
            </ul>
          </details>
        )}
        <div className="t-card-actions">
          {t.role && t.role !== "player" ? (
            <Link to={`${path}/director`} className="btn small">
              {t.role === "director" || t.role === "co_director" ? "Manage" : "Game day"}<span className="visually-hidden"> {t.name}</span>
            </Link>
          ) : registering && !t.entered ? (
            <Link to={`${path}/register`} className="btn primary small">
              Register<span className="visually-hidden"> for {t.name}</span>
            </Link>
          ) : (
            <Link to={path} className="btn small">
              {timing === "completed" ? "See results" : timing === "in_progress" ? "Follow live" : "View"}
              <span className="visually-hidden"> · {t.name}</span>
            </Link>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * Tournaments in titled groups: by default Active, Playing, Completed, Upcoming and
 * Past (a club's page); My events passes its own.
 */
export function TournamentSections({
  list,
  sections: given,
  followed,
  extra,
}: {
  list?: TournamentSummary[];
  sections?: Section[];
  followed?: ReadonlySet<string>;
  /** Something to add to a tournament's card. */
  extra?: (t: TournamentSummary) => ReactNode;
}) {
  const sections = given ?? sectionTournaments(list ?? []);
  return (
    <>
      {sections.map((s) => {
        const items = (
          <ul className="t-card-grid">
            {s.items.map(({ t, timing }) => (
              <TournamentCard key={t.id} t={t} timing={timing} following={followed?.has(t.id)} extra={extra?.(t)} />
            ))}
          </ul>
        );
        return s.collapsed ? (
          <details key={s.key} className="tournament-section" open={sections.length === 1}>
            <summary>
              <h2 className="section-title">
                {s.title} <span className="muted section-count">{s.items.length}</span>
              </h2>
            </summary>
            {items}
          </details>
        ) : (
          <div key={s.key} className="tournament-section">
            <h2 className="section-title">
              {s.title} <span className="muted section-count">{s.items.length}</span>
            </h2>
            {items}
          </div>
        );
      })}
    </>
  );
}

/** /tournaments: only tournaments you're registered for, play in, run, or follow on this device. Everything else is on Find events. */
export function TournamentsPage() {
  const { user, canCreate } = useSession();
  const { list, error } = useTournaments();
  const location = useLocation();
  const [followed] = useState(followedTournamentIds);
  const sections = list ? myTournamentSections(list, followed) : [];
  const checkIns = useSelfCheckIns();

  return (
    <section>
      <div className="page-head">
        <h1>My events</h1>
        <span className="row">
          <Link to="/find" className="btn small">
            Find events
          </Link>
          {user ? (
            <Link to={canCreate ? "/new" : "/apply"} className="btn primary small">
              {canCreate ? "New tournament" : "Run a tournament"}
            </Link>
          ) : (
            <Link to="/login" state={{ from: "/apply" }} className="btn small">
              Sign in to run a tournament
            </Link>
          )}
        </span>
      </div>
      {error && <p className="note error" role="alert">{error}</p>}
      {!list && !error && <Loading label="Finding your events…" />}
      {list && sections.length === 0 && (
        <div className="empty">
          <p>
            Tournaments you register for, play in{canCreate ? ", run" : ""} or follow show up here.
            {!user && " Sign in to see the ones you're registered for."}
          </p>
          <p>
            <Link to="/find?type=tournaments" className="btn primary">
              Find a tournament
            </Link>
          </p>
        </div>
      )}
      {list && (
        <TournamentSections
          sections={sections}
          followed={followed}
          extra={(t) => {
            const c = checkIns.list.find((x) => x.tournamentId === t.id);
            return c && <SelfCheckInButton checkIn={c} name={t.name} onDone={checkIns.update} />;
          }}
        />
      )}
      {list && sections.length > 0 && (
        <p className="muted small">
          Following a player or bracket adds its tournament here on this device.{" "}
          <Link className="btn small ghost" to="/find?type=tournaments">
            Find more tournaments
          </Link>
        </p>
      )}
      {user && <MyLeagues />}
      {user && !canCreate && (
        <p className="muted small">
          Want to run a tournament? Apply to be a Tournament Director. It&apos;s free.{" "}
          <Link className="btn small ghost" to="/apply">
            Apply
          </Link>
        </p>
      )}
      {!user && list && (
        <p className="muted small">
          Sign in to see the tournaments you're registered for, enter scores, or run your own.{" "}
          <Link className="btn small primary" to="/login" state={{ from: location.pathname }}>
            Sign in
          </Link>
        </p>
      )}
    </section>
  );
}

/** Street, city, state and ZIP; all required. */
function AddressFields({ value, onChange }: { value: Address; onChange: (a: Address) => void }) {
  const set = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...value, [k]: e.target.value });
  return (
    <fieldset className="plain-fieldset address-fields">
      <legend>Address</legend>
      <label>
        Street address
        <input required maxLength={120} autoComplete="street-address" value={value.street} onChange={set("street")} placeholder="e.g. 350 Lakeshore Blvd" />
      </label>
      <div className="field-trio">
        <label>
          City
          <input required maxLength={60} autoComplete="address-level2" value={value.city} onChange={set("city")} />
        </label>
        <label>
          State
          <select required autoComplete="address-level1" value={value.state} onChange={set("state")}>
            <option value="">Choose…</option>
            {US_STATES.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          ZIP code
          <input
            required
            inputMode="numeric"
            autoComplete="postal-code"
            pattern="\d{5}(-\d{4})?"
            maxLength={10}
            value={value.postalCode}
            onChange={set("postalCode")}
            title="5-digit ZIP code"
          />
        </label>
      </div>
    </fieldset>
  );
}

/** Name, venue, address, dates and courts: shared by the create form and director settings. */
export function TournamentFields({ value, onChange }: { value: TournamentInput; onChange: (v: TournamentInput) => void }) {
  const set = (k: keyof TournamentInput) => (e: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...value, [k]: k === "courts" ? Number(e.target.value) : e.target.value });
  return (
    <>
      <label>
        Name
        <input required maxLength={80} value={value.name} onChange={set("name")} placeholder="e.g. Spring Fling Open" />
      </label>
      <label>
        Venue name
        <input maxLength={80} value={value.venue} onChange={set("venue")} placeholder="e.g. Lakeside Rec Center" />
      </label>
      <AddressFields
        value={value.address ?? emptyAddress()}
        onChange={(address) => {
          // A new address picks the time zone again; the director can still change it.
          const zone = zoneForAddress(address);
          const timeZone = zone === zoneForAddress(value.address) ? value.timeZone : zone;
          onChange({ ...value, address, timeZone });
        }}
      />
      <label>
        Time zone
        <select value={value.timeZone || zoneForAddress(value.address)} onChange={(e) => onChange({ ...value, timeZone: e.target.value })}>
          {TIME_ZONES.map(([zone, name]) => (
            <option key={zone} value={zone}>
              {name}
            </option>
          ))}
        </select>
        <span className="muted small">Set from the address. All of this tournament&apos;s times use it.</span>
      </label>
      <div className="field-pair">
        <label>
          First day
          <input
            type="date"
            value={value.startDate ?? ""}
            onChange={(e) => {
              const start = e.target.value;
              const end = !value.endDate || value.endDate < start ? start : value.endDate;
              onChange({ ...value, startDate: start, endDate: start ? end : "" });
            }}
          />
        </label>
        <label>
          Last day
          <input type="date" value={value.endDate ?? ""} min={value.startDate || undefined} disabled={!value.startDate} onChange={set("endDate")} />
        </label>
      </div>
      {!value.startDate && value.dates && <span className="muted small">Currently “{value.dates}”. Pick the days so the tournament sorts and finishes on time.</span>}
      <label>
        Courts
        <input type="number" required min={1} max={64} value={value.courts || ""} onChange={set("courts")} />
        <span className="muted small">You can add or remove courts later.</span>
      </label>
    </>
  );
}

export function NewTournamentPage() {
  const { user, siteRole, clubs } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const hosts = clubs.filter((c) => c.roles.includes("director"));
  const siteDirector = canCreateTournaments(siteRole);
  const wanted = params.get("club");
  const [club, setClub] = useState<string>("");
  // "-" = no club (site-wide Tournament Directors only).
  const pick = club === "-" ? "" : club || (hosts.some((c) => c.slug === wanted) ? wanted! : (hosts[0]?.slug ?? ""));
  const [form, setForm] = useState<TournamentInput>({ name: "", venue: "", address: emptyAddress(), dates: "", startDate: "", endDate: "", courts: 4 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [standard, setStandard] = useState(true);

  if (user === undefined) return <Loading />;
  if (!user)
    return (
      <p className="empty">
        Sign in to create a tournament.{" "}
        <Link className="btn small primary" to="/login" state={{ from: "/new" }}>
          Sign in
        </Link>
      </p>
    );

  if (!siteDirector && hosts.length === 0)
    return (
      <p className="empty">
        Only Tournament Directors can create tournaments. Apply to be one, for a new club or one already here.{" "}
        <Link className="btn small ghost" to="/apply">
          Apply
        </Link>
      </p>
    );
  const host = hosts.find((c) => c.slug === pick);

  return (
    <section className="auth">
      <h1>New tournament</h1>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const { data } = await api<{ ok: boolean; error?: string; tournament?: TournamentSummary }>("POST", "/api/tournaments", { ...form, club: pick || undefined, standardBrackets: standard });
          setBusy(false);
          if (!data.ok || !data.tournament) return setError(data.error ?? "Couldn't create the tournament.");
          navigate(`/t/${encodeURIComponent(data.tournament.id)}/director`, { replace: true });
        }}
      >
        {(hosts.length > 1 || (hosts.length > 0 && siteDirector)) && (
          <label>
            Hosted by
            <select value={pick || "-"} onChange={(e) => setClub(e.target.value)}>
              {hosts.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
              {siteDirector && <option value="-">No club</option>}
            </select>
          </label>
        )}
        {hosts.length === 1 && !siteDirector && host && (
          <p className="small">
            Hosted by <ClubChip club={host} />
          </p>
        )}
        <TournamentFields value={form} onChange={setForm} />
        <label className="check-row">
          <input type="checkbox" checked={standard} onChange={(e) => setStandard(e.target.checked)} /> Start with the standard divisions ({STANDARD_BRACKETS.length}: doubles, mixed and singles, 2.5 to 5.0+, open and 50+)
        </label>
        <p className="muted small">{host ? `${host.name}'s members help run it, with the roles they have in the club.` : "You'll be its Tournament Director."} You can remove the divisions you won't run, or add your own, under Registration.</p>
        {error && <p className="note error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Creating…" : "Create tournament"}
        </button>
      </form>
    </section>
  );
}

/** Site-wide account page: who you are and your tournaments. */
export function SiteAccountPage() {
  const { user, siteRole, logout } = useSession();
  const { list } = useTournaments();
  const navigate = useNavigate();
  if (user === undefined) return <Loading />;
  if (!user)
    return (
      <p className="empty">
        Sign in to see your account.{" "}
        <Link className="btn small primary" to="/login" state={{ from: "/account" }}>
          Sign in
        </Link>
      </p>
    );
  const mine = list?.filter((t) => t.role) ?? [];
  return (
    <section className="auth">
      <h1>Account</h1>
      <div className="card form">
        <p>
          <Link className="btn small ghost" to="/u/me">
            Your profile and medals
          </Link>
        </p>
        <p>
          <strong>{user.name}</strong>
          <br />
          <span className="muted">{user.email}</span>
          <br />
          <span className="pill pill-ready">{SITE_ROLE_LABELS[siteRole ?? "none"]}</span>
        </p>
        {siteRole === "owner" && (
          <p>
            <Link className="btn small ghost" to="/admin">
              Manage users and roles
            </Link>
          </p>
        )}
        {mine.length > 0 ? (
          <ul className="plain-list link-list">
            {mine.map((t) => (
              <li key={t.id}>
                <Link to={`/t/${encodeURIComponent(t.id)}`}>{t.name}</Link> <span className="muted small">· {ROLE_LABEL[t.role!]}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">You aren't directing or playing in any tournament yet. Players link their profile with a claim code from the director.</p>
        )}
        <button
          type="button"
          className="btn ghost"
          onClick={async () => {
            await logout();
            navigate("/", { replace: true });
          }}
        >
          Sign out
        </button>
      </div>
      <MyClubsCard />
      <MatchNotificationsCard />
      <MyRatingsCard />
      <DeleteAccountCard />
    </section>
  );
}
