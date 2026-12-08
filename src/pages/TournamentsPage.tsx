import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "../nav";
import { api, useSession } from "../session";
import type { BracketSignup, TournamentInput, TournamentSummary } from "../shared/api";
import { canCreateTournaments, SITE_ROLE_LABELS } from "../shared/permissions";
import type { TournamentTiming } from "../shared/dates";
import { sectionTournaments } from "../shared/sections";
import { MyRatingsCard , NameList } from "../ui/Ratings";

// Site-wide pages: every tournament on this server, and creating a new one.

function useTournaments() {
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

const ROLE_LABEL = { director: "Tournament Director", co_director: "Co-Director", player: "Playing" } as const;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const SIGNUP_STATUS = { drawn: null, open: "Registering", closed: "Registration closed" } as const;

/** One bracket: its count (teams for doubles, players for singles), expanding to the names. */
function BracketSignupRow({ b }: { b: BracketSignup }) {
  const doubles = b.teamSize > 1;
  const teams = b.teams ?? [];
  const status = SIGNUP_STATUS[b.status];
  return (
    <li>
      <details className="bracket-signup">
        <summary>
          <span>
            {b.name}
            {status && <span className="muted small"> · {status}</span>}
          </span>
          <strong>{doubles ? plural(teams.length, "team") : plural(b.players, "player")}</strong>
        </summary>
        {teams.length === 0 ? (
          <p className="muted small">Nobody has signed up yet.</p>
        ) : (
          <ol className="bracket-names">
            {teams.map((t, i) => (
              <li key={i}>
                {t.names.length ? <NameList names={t.names} ratings={t.ratings} sep=" & " kind={doubles ? "doubles" : "singles"} /> : "Player"}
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

function TournamentRow({ t, timing }: { t: TournamentSummary; timing: TournamentTiming }) {
  const brackets = t.bracketSignups ?? [];
  const tag = TIMING[timing];
  return (
    <li className="tournament-item">
      <Link to={`/t/${encodeURIComponent(t.id)}`} className="event-row">
        <div className="event-row-main">
          <strong>{t.name}</strong>
          <span className="muted small">{[t.dates || "Dates not set", t.venue].filter(Boolean).join(" · ")}</span>
        </div>
        <div className="event-row-side">
          <span className="row tournament-tags">
            {tag && <span className={`pill ${tag.cls}`}>{tag.label}</span>}
            {t.role ? (
              <span className="pill">{t.role === "player" && timing === "completed" ? "Played" : ROLE_LABEL[t.role]}</span>
            ) : (
              t.entered && <span className="pill">{timing === "completed" ? "Played" : "Registered"}</span>
            )}
            {t.isDemo && <span className="pill">Demo</span>}
            {t.registrationOpen && timing !== "completed" && <span className="pill pill-reg-open">Registration open</span>}
          </span>
          <span className="small">
            <strong>{plural(t.players, "player")}</strong> {timing === "completed" ? "played" : "signed up"}
          </span>
          <span className="muted small">
            {plural(t.brackets, "bracket")} · {plural(t.courts, "court")}
          </span>
        </div>
        <span className="chev" aria-hidden>
          ›
        </span>
      </Link>
      {brackets.length > 0 && (
        <details className="bracket-signups">
          <summary>Players by bracket ({brackets.length})</summary>
          <ul>
            {brackets.map((b) => (
              <BracketSignupRow key={b.id} b={b} />
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function TournamentsPage() {
  const { user, siteRole } = useSession();
  const { list, error } = useTournaments();
  const location = useLocation();
  const sections = list ? sectionTournaments(list) : [];

  return (
    <section>
      <div className="page-head">
        <h1>Tournaments</h1>
        {user ? (
          canCreateTournaments(siteRole) && (
            <Link to="/new" className="btn primary small">
              New tournament
            </Link>
          )
        ) : (
          <Link to="/login" state={{ from: "/new" }} className="btn small">
            Sign in to run a tournament
          </Link>
        )}
      </div>
      {error && <p className="note error">{error}</p>}
      {!list && !error && <p className="muted">Loading…</p>}
      {list && list.length === 0 && (
        <p className="empty">No tournaments yet. {canCreateTournaments(siteRole) ? <Link to="/new">Create the first one</Link> : null}</p>
      )}
      {user && !canCreateTournaments(siteRole) && (
        <p className="muted small">Want to run a tournament? Ask the site owner to give your account the Tournament Director role.</p>
      )}
      {sections.map((s) => {
        const items = (
          <ul className="event-list">
            {s.items.map(({ t, timing }) => (
              <TournamentRow key={t.id} t={t} timing={timing} />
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
      {!user && list && list.length > 0 && (
        <p className="muted small">
          You can follow players and brackets in any tournament without an account.{" "}
          <Link to="/login" state={{ from: location.pathname }}>
            Sign in
          </Link>{" "}
          to see the tournaments you're registered for, enter scores, or run your own.
        </p>
      )}
    </section>
  );
}

/** Name, venue, dates and courts: shared by the create form and director settings. */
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
        Venue
        <input maxLength={80} value={value.venue} onChange={set("venue")} placeholder="e.g. Lakeside Rec Center" />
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
  const { user, siteRole } = useSession();
  const navigate = useNavigate();
  const [form, setForm] = useState<TournamentInput>({ name: "", venue: "", dates: "", startDate: "", endDate: "", courts: 4 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user === undefined) return <p className="muted">Loading…</p>;
  if (!user)
    return (
      <p className="empty">
        <Link to="/login" state={{ from: "/new" }}>
          Sign in
        </Link>{" "}
        to create a tournament.
      </p>
    );

  if (!canCreateTournaments(siteRole))
    return <p className="empty">Creating tournaments needs the Tournament Director role. Ask the site owner to give it to your account.</p>;

  return (
    <section className="auth">
      <h1>New tournament</h1>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const { data } = await api<{ ok: boolean; error?: string; tournament?: TournamentSummary }>("POST", "/api/tournaments", form);
          setBusy(false);
          if (!data.ok || !data.tournament) return setError(data.error ?? "Couldn't create the tournament.");
          navigate(`/t/${encodeURIComponent(data.tournament.id)}/director`, { replace: true });
        }}
      >
        <TournamentFields value={form} onChange={setForm} />
        <p className="muted small">You'll be its Tournament Director. Next you can add brackets directly, or open registration and draw brackets from the sign-ups.</p>
        {error && <p className="note error">{error}</p>}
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
  if (user === undefined) return <p className="muted">Loading…</p>;
  if (!user)
    return (
      <p className="empty">
        <Link to="/login" state={{ from: "/account" }}>
          Sign in
        </Link>{" "}
        to see your account.
      </p>
    );
  const mine = list?.filter((t) => t.role) ?? [];
  return (
    <section className="auth">
      <h1>Account</h1>
      <div className="card form">
        <p>
          <strong>{user.name}</strong>
          <br />
          <span className="muted">{user.email}</span>
          <br />
          <span className="pill pill-ready">{SITE_ROLE_LABELS[siteRole ?? "none"]}</span>
        </p>
        {siteRole === "owner" && (
          <p>
            <Link to="/admin">Manage users and roles ›</Link>
          </p>
        )}
        {mine.length > 0 ? (
          <ul className="plain-list">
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
      <MyRatingsCard />
    </section>
  );
}
