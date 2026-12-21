import { Loading } from "../ui/Loading";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "../nav";
import { api, useSession } from "../session";
import { canCreateTournaments } from "../shared/permissions";
import {
  LEAGUE_LIMITS,
  nightLabel,
  type ActiveLeague,
  type LeagueDetail,
  type LeagueGame,
  type LeagueInvite,
  type LeagueNight,
  type LeagueSummary,
  type NewLeagueInput,
} from "../shared/league";
import { US_STATES } from "../shared/address";

// Weekly league nights: a season of nights where players rotate partners.
// Rules and scheduling live in src/shared/league.ts; the server checks everything again.

type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const where = (l: Pick<LeagueSummary, "venue" | "city" | "state">) => [l.venue, [l.city, l.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ");

function LeagueCard({ l }: { l: LeagueSummary }) {
  return (
    <li>
      <Link to={`/leagues/${encodeURIComponent(l.id)}`} className="card league-card">
        <strong>{l.name}</strong>
        <span className="muted small">{[l.schedule, where(l)].filter(Boolean).join(" · ")}</span>
        <span className="small">
          {l.weeks} weeks from {nightLabel(l.startsOn)} · {l.players}/{l.maxPlayers} players
          {l.nextNight ? ` · next night ${nightLabel(l.nextNight)}` : " · season over"}
        </span>
        <span className="row gap small">
          {l.joined && <span className="pill pill-ready">✓ You're in</span>}
          {l.status === "closed" && <span className="pill">Not taking players</span>}
        </span>
      </Link>
    </li>
  );
}

/** A league in season, for everyone: shows activity, never who's playing. */
function ActiveCard({ a }: { a: ActiveLeague }) {
  const body = (
    <>
      <span className="row gap league-card-title">
        <strong>{a.name}</strong>
        {a.live ? <span className="pill pill-called">On now</span> : <span className="pill">In season</span>}
      </span>
      <span className="muted small">{[a.schedule, [a.city, a.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}</span>
      <span className="small">
        Week {a.week} of {a.weeks} · {a.players} player{a.players === 1 ? "" : "s"}
      </span>
      {!a.id && (
        <span className="muted small league-private">
          <span aria-hidden>🔒</span> Invite only
        </span>
      )}
    </>
  );
  return <li>{a.id ? <Link to={`/leagues/${encodeURIComponent(a.id)}`} className="card league-card">{body}</Link> : <div className="card league-card static">{body}</div>}</li>;
}

type ListRes = { mine: LeagueSummary[]; active: ActiveLeague[]; canCreate: boolean };

export function LeaguesPage() {
  const { user } = useSession();
  const [data, setData] = useState<ListRes | null>(null);
  useEffect(() => {
    api<Res<ListRes>>("GET", "/api/leagues").then(({ data }) => data.ok && setData(data));
  }, [user?.id]);
  if (!data) return <Loading label="Finding leagues…" />;
  return (
    <section>
      <div className="page-head">
        <h1>Leagues</h1>
        {data.canCreate && (
          <Link className="btn primary" to="/leagues/new">
            New league
          </Link>
        )}
      </div>
      <p className="muted">
        Weekly league nights: show up, get new partners every round, and climb the season standings. Leagues are private: the organizer shares an invite link with
        their players.
      </p>
      <h2>Your leagues</h2>
      {data.mine.length > 0 ? (
        <ul className="league-list">
          {data.mine.map((l) => (
            <LeagueCard key={l.id} l={l} />
          ))}
        </ul>
      ) : (
        <div className="card league-empty">
          <strong>Not in a league yet?</strong>
          <p className="muted small">Ask your league's organizer for its invite link. Open it and tap Join; the league shows up here.</p>
        </div>
      )}
      <h2>Happening now</h2>
      {data.active.length ? (
        <ul className="league-list">
          {data.active.map((a, i) => (
            <ActiveCard key={a.id ?? `${a.name}-${i}`} a={a} />
          ))}
        </ul>
      ) : (
        <p className="muted">No leagues are in season right now.</p>
      )}
    </section>
  );
}

const nextTuesday = () => {
  const d = new Date();
  d.setDate(d.getDate() + ((2 - d.getDay() + 7) % 7 || 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

type FormValues = Omit<NewLeagueInput, "club">;

/** The league's settings: used to create a league and to edit one. */
function LeagueForm({
  initial,
  submitLabel,
  busyLabel,
  onSubmit,
  before,
  after,
  onCancel,
}: {
  initial: FormValues;
  submitLabel: string;
  busyLabel: string;
  onSubmit: (v: FormValues) => Promise<string | null>;
  before?: React.ReactNode;
  after?: React.ReactNode;
  onCancel?: () => void;
}) {
  const [form, setForm] = useState<FormValues>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FormValues>(k: K, v: FormValues[K]) => setForm((f) => ({ ...f, [k]: v }));
  const num = (k: "weeks" | "courts" | "roundsPerNight" | "gamesTo" | "maxPlayers", label: string) => (
    <label>
      {label}
      <input type="number" required min={LEAGUE_LIMITS[k][0]} max={LEAGUE_LIMITS[k][1]} value={form[k]} onChange={(e) => set(k, Number(e.target.value))} />
    </label>
  );
  return (
    <form
      className="card form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(await onSubmit(form));
        setBusy(false);
      }}
    >
      {before}
      <label>
        League name
        <input required maxLength={80} value={form.name} placeholder="Tuesday Night Mixer" onChange={(e) => set("name", e.target.value)} />
      </label>
      <label>
        Venue
        <input maxLength={80} value={form.venue} placeholder="Lakeside Rec Center" onChange={(e) => set("venue", e.target.value)} />
      </label>
      <div className="form-grid">
        <label>
          City
          <input maxLength={60} value={form.city} onChange={(e) => set("city", e.target.value)} />
        </label>
        <label>
          State
          <select value={form.state} onChange={(e) => set("state", e.target.value)}>
            <option value="">—</option>
            {US_STATES.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="form-grid">
        <label>
          Day and time
          <input maxLength={60} value={form.schedule} placeholder="Tuesdays 6:30 PM" onChange={(e) => set("schedule", e.target.value)} />
        </label>
        <label>
          First night
          <input type="date" required value={form.startsOn} onChange={(e) => set("startsOn", e.target.value)} />
        </label>
        {num("weeks", "Weeks")}
      </div>
      <div className="form-grid">
        {num("courts", "Courts")}
        {num("roundsPerNight", "Rounds per night")}
        {num("gamesTo", "Games to")}
        {num("maxPlayers", "Player limit")}
      </div>
      {after}
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? busyLabel : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export function NewLeaguePage() {
  const { user, siteRole, clubs } = useSession();
  const navigate = useNavigate();
  const hosts = clubs.filter((c) => c.role !== "staff");
  const siteDirector = canCreateTournaments(siteRole);
  const [club, setClub] = useState(hosts[0]?.slug ?? "");
  if (user === undefined) return <Loading />;
  if (!user || (!siteDirector && hosts.length === 0))
    return (
      <p className="empty">
        Leagues are run by clubs. <Link to="/clubs/new">Start a club</Link>, or ask a club admin to make you one of its directors.
      </p>
    );
  return (
    <section className="auth">
      <h1>New league</h1>
      <LeagueForm
        initial={{ name: "", venue: "", city: "", state: "", schedule: "Tuesdays 6:30 PM", startsOn: nextTuesday(), weeks: 8, courts: 4, roundsPerNight: 6, gamesTo: 11, maxPlayers: 24 }}
        submitLabel="Create league"
        busyLabel="Creating…"
        onSubmit={async (form) => {
          const { data } = await api<Res<{ id: string }>>("POST", "/api/leagues", { ...form, club: club || undefined });
          if (!data.ok) return data.error;
          navigate(`/leagues/${encodeURIComponent(data.id)}`, { replace: true, state: { created: true } });
          return null;
        }}
        before={
          hosts.length > 0 && (
            <label>
              Run by
              <select value={club} onChange={(e) => setClub(e.target.value)}>
                {hosts.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name}
                  </option>
                ))}
                {siteDirector && <option value="">No club</option>}
              </select>
            </label>
          )
        }
        after={
          <p className="muted small">
            Leagues are private. Once it's created, you'll get an invite link to send your players. Each night you check in who's there and Ordinal builds the rounds:
            doubles with new partners every round, and sit-outs shared fairly. Players enter their own scores; every game won counts toward the season standings.
          </p>
        }
      />
    </section>
  );
}

/** Opened from the organizer's share link: see the league, then join it. */
export function LeagueJoinPage() {
  const { code = "" } = useParams();
  const { user } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [inv, setInv] = useState<LeagueInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Res<{ invite: LeagueInvite }>>("GET", `/api/leagues/invite/${encodeURIComponent(code)}`).then(({ data }) => (data.ok ? setInv(data.invite) : setError(data.error)));
  }, [code, user?.id]);
  if (error)
    return (
      <section className="auth">
        <div className="card">
          <h1>Invite link not working</h1>
          <p className="muted">{error}</p>
          <Link to="/leagues">See your leagues</Link>
        </div>
      </section>
    );
  if (!inv) return <Loading label="Opening your invite…" />;
  const open = `/leagues/${encodeURIComponent(inv.id)}`;
  const full = inv.players >= inv.maxPlayers;
  return (
    <section className="auth">
      <div className="card league-invite">
        <p className="lp-eyebrow">League invite</p>
        <h1>{inv.name}</h1>
        <dl className="league-facts">
          {inv.schedule && (
            <div>
              <dt>When</dt>
              <dd>{inv.schedule}</dd>
            </div>
          )}
          {where(inv) && (
            <div>
              <dt>Where</dt>
              <dd>{where(inv)}</dd>
            </div>
          )}
          <div>
            <dt>Season</dt>
            <dd>
              {inv.weeks} week{inv.weeks === 1 ? "" : "s"} from {nightLabel(inv.startsOn)}
            </dd>
          </div>
          <div>
            <dt>Players</dt>
            <dd>
              {inv.players} of {inv.maxPlayers} spots taken
            </dd>
          </div>
        </dl>
        {inv.joined || inv.canManage ? (
          <>
            <p className="note success" role="status">
              {inv.joined ? "✓ You're already in this league." : "You run this league."}
            </p>
            <Link className="btn primary" to={open}>
              Open the league
            </Link>
          </>
        ) : !user ? (
          <>
            <p className="muted">Sign in or create a free account to join. You'll come right back here.</p>
            <div className="row wrap">
              <Link className="btn primary" to="/signup" state={{ from: location.pathname }}>
                Create a free account
              </Link>
              <Link className="btn" to="/login" state={{ from: location.pathname }}>
                Sign in
              </Link>
            </div>
          </>
        ) : inv.status !== "open" || full || !inv.nextNight ? (
          <p className="note" role="status">
            {!inv.nextNight ? "This season is over." : full ? "This league is full." : "This league isn't taking new players right now."} Ask the organizer if you'd like a
            spot.
          </p>
        ) : (
          <>
            <p className="muted small">Joining adds you to the roster. The organizer checks in who's there each night, and you'll get new partners every round.</p>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const { data } = await api<Res<{ id: string }>>("POST", `/api/leagues/invite/${encodeURIComponent(code)}/join`, {});
                setBusy(false);
                if (!data.ok) return setError(data.error);
                navigate(open, { replace: true, state: { justJoined: true } });
              }}
            >
              {busy ? "Joining…" : `Join ${inv.name}`}
            </button>
          </>
        )}
      </div>
    </section>
  );
}

export function LeaguePage() {
  const { id = "" } = useParams();
  const { user, notify } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const arrived = (location.state ?? {}) as { justJoined?: boolean; created?: boolean };
  const [welcome, setWelcome] = useState(!!arrived.justJoined);
  const [l, setL] = useState<LeagueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<"nights" | "standings" | "players">(arrived.created ? "players" : "nights");
  const base = `/api/leagues/${encodeURIComponent(id)}`;
  const load = useCallback(
    () =>
      api<Res<{ league: LeagueDetail }>>("GET", base).then(({ data }) => {
        if (!data.ok) return setError(data.error);
        setL(data.league);
      }),
    [base],
  );
  useEffect(() => {
    load();
  }, [load, user?.id]);
  /** Sends a change, shows any error, and reloads. */
  const call = async <T,>(method: string, path: string, body: unknown = {}): Promise<Res<T>> => {
    const { data } = await api<Res<T>>(method, base + path, body);
    if (!data.ok) notify(data.error);
    await load();
    return data;
  };

  if (error)
    return (
      <section className="auth">
        <div className="card">
          <h1>Private league</h1>
          <p className="muted">{error}</p>
          <Link to="/leagues">‹ Your leagues</Link>
        </div>
      </section>
    );
  if (!l) return <Loading />;
  const next = l.nights.find((n) => n.status === "live") ?? l.nights.find((n) => n.status === "planned");

  return (
    <section>
      <p className="small">
        <Link to="/leagues">‹ All leagues</Link>
      </p>
      {welcome && l.joined && (
        <div className="card league-welcome" role="status">
          <div>
            <p className="league-welcome-title">
              <span aria-hidden>🎉</span> You're in! Welcome to {l.name}.
            </p>
            <p className="small">
              {next ? (
                <>
                  {next.status === "live" ? "A night is on now" : `Your first night is ${nightLabel(next.date)}`}
                  {l.schedule ? ` · ${l.schedule}` : ""}
                  {where(l) ? ` · ${where(l)}` : ""}.
                </>
              ) : (
                "The organizer will add nights soon."
              )}{" "}
              We emailed you the details.
            </p>
          </div>
          <button type="button" className="btn small ghost" onClick={() => setWelcome(false)}>
            Got it
          </button>
        </div>
      )}
      <div className="page-head">
        <div>
          <h1>{l.name}</h1>
          <p className="muted">
            {[l.schedule, where(l)].filter(Boolean).join(" · ")}
            <br />
            {l.weeks} weeks from {nightLabel(l.startsOn)} · {l.courts} courts · games to {l.gamesTo} · {l.players}/{l.maxPlayers} players
          </p>
          <p className="row gap wrap small">
            {l.joined && <span className="pill pill-ready">✓ You're in this league</span>}
            {l.canManage && <span className="pill">Organizer</span>}
            {l.status === "closed" && <span className="pill">Not taking new players</span>}
            {l.joined && next && next.status === "planned" && <span className="muted">Next night: {nightLabel(next.date)}</span>}
          </p>
        </div>
        <div className="row wrap">
          {l.canManage && !editing && (
            <button type="button" className="btn" onClick={() => setEditing(true)}>
              Edit league
            </button>
          )}
          {l.joined && (
            <button
              type="button"
              className="btn ghost"
              onClick={async () => {
                if (!confirm(`Leave ${l.name}? Your past games stay in the standings, but you'll need the invite link to come back.`)) return;
                const { data } = await api<Res>("POST", `${base}/leave`, {});
                if (!data.ok) return notify(data.error);
                notify(`You left ${l.name}`);
                navigate("/leagues", { replace: true });
              }}
            >
              Leave league
            </button>
          )}
        </div>
      </div>

      {l.canManage && editing && (
        <EditLeague
          l={l}
          onCancel={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            notify("League updated");
            await load();
          }}
          onDelete={async () => {
            if (!confirm(`Delete ${l.name} and all its nights and scores? This can't be undone.`)) return;
            const { data } = await api<Res>("DELETE", base, {});
            if (!data.ok) return notify(data.error);
            notify(`Deleted ${l.name}`);
            navigate("/leagues", { replace: true });
          }}
          base={base}
        />
      )}

      {l.canManage && !editing && <InviteCard l={l} base={base} onChange={load} highlight={!!arrived.created} />}

      <div className="tabs sub" role="tablist">
        {(
          [
            ["nights", "Nights"],
            ["standings", "Standings"],
            ["players", `Players (${l.roster.length})`],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "nights" && <Nights l={l} me={user?.id} call={call} />}
      {tab === "standings" && <Standings l={l} me={user?.id} />}
      {tab === "players" && <Players l={l} call={call} />}
    </section>
  );
}

/** The organizer's share link: the only way players can join. */
function InviteCard({ l, base, onChange, highlight }: { l: LeagueDetail; base: string; onChange: () => Promise<unknown>; highlight: boolean }) {
  const { notify } = useSession();
  const [copied, setCopied] = useState(false);
  if (!l.inviteCode) return null;
  const url = `${window.location.origin}/leagues/join/${l.inviteCode}`;
  return (
    <div className={`card league-invite-card ${highlight ? "highlight" : ""}`}>
      <div>
        <strong>Invite players</strong>
        <p className="muted small">
          This league is private. Send this link to your players; it's the only way to join. {l.status === "closed" ? "Sign-ups are paused, so the link won't let anyone join until you reopen them." : ""}
        </p>
      </div>
      <div className="league-invite-link">
        <input readOnly value={url} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
        <button
          type="button"
          className="btn primary small"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              notify("Couldn't copy. Select the link and copy it yourself.");
            }
          }}
        >
          {copied ? "Copied ✓" : "Copy link"}
        </button>
      </div>
      <div className="row wrap small">
        <button
          type="button"
          className="link small"
          onClick={async () => {
            const { data } = await api<Res>("PATCH", base, { status: l.status === "open" ? "closed" : "open" });
            if (!data.ok) return notify(data.error);
            notify(l.status === "open" ? "Sign-ups paused" : "Sign-ups reopened");
            await onChange();
          }}
        >
          {l.status === "open" ? "Pause sign-ups" : "Reopen sign-ups"}
        </button>
        <button
          type="button"
          className="link small"
          onClick={async () => {
            if (!confirm("Make a new invite link? The current link will stop working. Players already in the league stay in.")) return;
            const { data } = await api<Res>("POST", `${base}/invite/reset`, {});
            if (!data.ok) return notify(data.error);
            notify("New invite link ready. The old one no longer works.");
            await onChange();
          }}
        >
          Get a new link
        </button>
      </div>
    </div>
  );
}

function EditLeague({ l, base, onCancel, onSaved, onDelete }: { l: LeagueDetail; base: string; onCancel: () => void; onSaved: () => Promise<void>; onDelete: () => Promise<void> }) {
  const played = l.nights.some((n) => n.status !== "planned");
  return (
    <div className="league-edit">
      <h2>Edit league</h2>
      <LeagueForm
        initial={{
          name: l.name,
          venue: l.venue,
          city: l.city,
          state: l.state,
          schedule: l.schedule,
          startsOn: l.startsOn,
          weeks: l.weeks,
          courts: l.courts,
          roundsPerNight: l.roundsPerNight,
          gamesTo: l.gamesTo,
          maxPlayers: l.maxPlayers,
        }}
        submitLabel="Save changes"
        busyLabel="Saving…"
        onCancel={onCancel}
        onSubmit={async (form) => {
          const { data } = await api<Res>("PATCH", base, form);
          if (!data.ok) return data.error;
          await onSaved();
          return null;
        }}
        after={
          <p className="muted small">
            {played
              ? "Nights already played keep their dates; the rest move to match the first night and number of weeks. "
              : "Night dates follow the first night, one week apart. "}
            To move a single night (a rainout or holiday), open it on the Nights tab. Players are added and removed on the Players tab.
          </p>
        }
      />
      <p className="small">
        <button type="button" className="link small danger" onClick={onDelete}>
          Delete this league
        </button>
      </p>
    </div>
  );
}

type Call = <T>(method: string, path: string, body?: unknown) => Promise<Res<T>>;

function Nights({ l, me, call }: { l: LeagueDetail; me?: string; call: Call }) {
  // Open the night that's on now (or next) by default.
  const current = l.nights.find((n) => n.status === "live") ?? l.nights.find((n) => n.status === "planned") ?? l.nights[l.nights.length - 1];
  const [open, setOpen] = useState<number | null>(current?.week ?? null);
  return (
    <div className="league-nights">
      {l.nights.map((n) => (
        <div key={n.week} className={`card league-night ${n.status}`}>
          <button type="button" className="league-night-head" aria-expanded={open === n.week} onClick={() => setOpen(open === n.week ? null : n.week)}>
            <strong>Week {n.week}</strong>
            <span>{nightLabel(n.date)}</span>
            <span className={`pill ${n.status === "live" ? "pill-called" : n.status === "done" ? "pill-final" : ""}`}>
              {n.status === "live" ? "On now" : n.status === "done" ? "Done" : "Upcoming"}
            </span>
            <span className="chev" aria-hidden>
              {open === n.week ? "▾" : "▸"}
            </span>
          </button>
          {open === n.week && <NightBody l={l} n={n} me={me} call={call} />}
        </div>
      ))}
    </div>
  );
}

function NightBody({ l, n, me, call }: { l: LeagueDetail; n: LeagueNight; me?: string; call: Call }) {
  const [checkingIn, setCheckingIn] = useState(false);
  const scored = n.rounds.some((r) => r.games.some((g) => g.score));
  const path = `/nights/${n.week}`;

  if (n.status === "planned" || checkingIn) {
    if (!l.canManage) return <p className="muted small">The organizer checks players in when the night starts. Rounds show up here.</p>;
    return (
      <>
        {n.status === "planned" && !checkingIn && <MoveNight n={n} save={(date) => call("PUT", `${path}/date`, { date })} />}
        <CheckIn l={l} initial={n.present.length ? n.present : l.roster.map((r) => r.userId)} onCancel={checkingIn ? () => setCheckingIn(false) : undefined} start={async (present) => {
      const out = await call("POST", `${path}/start`, { present });
      if (out.ok) setCheckingIn(false);
    }} />
      </>
    );
  }

  const name = (id: string) => l.names[id] ?? "Player";
  const team = (ids: string[]) => ids.map(name).join(" & ");
  return (
    <div className="league-rounds">
      <p className="muted small">
        {n.present.length} players checked in. {l.canManage ? "" : "Players in a game can enter its score."}
      </p>
      {n.rounds.map((r, ri) => (
        <div key={ri} className="league-round">
          <h4>Round {ri + 1}</h4>
          {r.games.map((g, gi) => (
            <GameRow
              key={gi}
              g={g}
              label={`Court ${g.court}`}
              a={team(g.a)}
              b={team(g.b)}
              mine={!!me && [...g.a, ...g.b].includes(me)}
              canEdit={l.canManage || (n.status !== "done" && !!me && [...g.a, ...g.b].includes(me))}
              gamesTo={l.gamesTo}
              save={(score) => call("PUT", `${path}/rounds/${ri}/games/${gi}`, { score })}
            />
          ))}
          {r.byes.length > 0 && <p className="muted small">Sitting out: {r.byes.map(name).join(", ")}</p>}
        </div>
      ))}
      {l.canManage && (
        <div className="row wrap">
          {n.status === "live" ? (
            <button type="button" className="btn primary small" onClick={() => call("PUT", `${path}/status`, { status: "done" })}>
              Finish night
            </button>
          ) : (
            <button type="button" className="btn small ghost" onClick={() => call("PUT", `${path}/status`, { status: "live" })}>
              Reopen night
            </button>
          )}
          {!scored && (
            <button type="button" className="btn small ghost" onClick={() => setCheckingIn(true)}>
              Change check-in and reshuffle
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Organizers move one night that hasn't started: a rainout, a holiday. */
function MoveNight({ n, save }: { n: LeagueNight; save: (date: string) => Promise<Res> }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(n.date);
  if (!open)
    return (
      <p className="small">
        <button type="button" className="link small" onClick={() => setOpen(true)}>
          Move this night to another date
        </button>
      </p>
    );
  return (
    <form
      className="row wrap league-move"
      onSubmit={async (e) => {
        e.preventDefault();
        if ((await save(date)).ok) setOpen(false);
      }}
    >
      <label className="small">
        New date for week {n.week}
        <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <button type="submit" className="btn small primary">
        Move night
      </button>
      <button type="button" className="btn small ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}

function CheckIn({ l, initial, start, onCancel }: { l: LeagueDetail; initial: string[]; start: (present: string[]) => Promise<void>; onCancel?: () => void }) {
  const [here, setHere] = useState<Set<string>>(() => new Set(initial.filter((id) => l.roster.some((r) => r.userId === id))));
  const [busy, setBusy] = useState(false);
  const games = Math.min(l.courts, Math.floor(here.size / 4));
  const sitting = here.size - games * 4;
  if (!l.roster.length) return <p className="muted small">No one has joined yet. Send players the invite link above, or add them on the Players tab.</p>;
  return (
    <div className="league-checkin">
      <p className="small">
        <strong>Check in who's here.</strong> {here.size} checked in
        {games > 0 ? ` → ${games} game${games > 1 ? "s" : ""} per round${sitting ? `, ${sitting} sitting out each round (taking turns)` : ""}.` : ". Need at least 4."}
      </p>
      <div className="row gap wrap small">
        <button type="button" className="link small" onClick={() => setHere(new Set(l.roster.map((r) => r.userId)))}>
          Everyone
        </button>
        <button type="button" className="link small" onClick={() => setHere(new Set())}>
          No one
        </button>
      </div>
      <ul className="league-checkin-list">
        {l.roster.map((r) => (
          <li key={r.userId}>
            <label className="check-row">
              <input
                type="checkbox"
                checked={here.has(r.userId)}
                onChange={(e) => {
                  const next = new Set(here);
                  if (e.target.checked) next.add(r.userId);
                  else next.delete(r.userId);
                  setHere(next);
                }}
              />{" "}
              {r.name}
            </label>
          </li>
        ))}
      </ul>
      <div className="row">
        <button
          type="button"
          className="btn primary small"
          disabled={busy || games < 1}
          onClick={async () => {
            setBusy(true);
            await start([...here]);
            setBusy(false);
          }}
        >
          {busy ? "Building rounds…" : `Start night: ${l.roundsPerNight} rounds`}
        </button>
        {onCancel && (
          <button type="button" className="btn small ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

function GameRow({
  g,
  label,
  a,
  b,
  mine,
  canEdit,
  gamesTo,
  save,
}: {
  g: LeagueGame;
  label: string;
  a: string;
  b: string;
  mine: boolean;
  canEdit: boolean;
  gamesTo: number;
  save: (score: [number, number] | null) => Promise<Res>;
}) {
  const [editing, setEditing] = useState(false);
  const [sa, setSa] = useState("");
  const [sb, setSb] = useState("");
  const won = g.score ? (g.score[0] > g.score[1] ? "a" : "b") : null;
  return (
    <div className={`league-game ${mine ? "mine" : ""}`}>
      <span className="muted small league-court">{label}</span>
      <span className={`league-team ${won === "a" ? "won" : ""}`}>{a}</span>
      <span className="league-score">
        {editing ? (
          <form
            className="row gap"
            onSubmit={async (e) => {
              e.preventDefault();
              if ((await save([Number(sa), Number(sb)])).ok) setEditing(false);
            }}
          >
            <input aria-label={`${a} score`} type="number" min={0} max={99} required value={sa} onChange={(e) => setSa(e.target.value)} />
            <span>–</span>
            <input aria-label={`${b} score`} type="number" min={0} max={99} required value={sb} onChange={(e) => setSb(e.target.value)} />
            <button type="submit" className="btn small primary">
              Save
            </button>
            <button type="button" className="btn small ghost" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </form>
        ) : g.score ? (
          <strong>
            {g.score[0]}–{g.score[1]}
          </strong>
        ) : (
          <span className="muted">vs</span>
        )}
      </span>
      <span className={`league-team ${won === "b" ? "won" : ""}`}>{b}</span>
      {canEdit && !editing && (
        <button
          type="button"
          className="link small"
          title={`Games to ${gamesTo}`}
          onClick={() => {
            setSa(g.score ? String(g.score[0]) : "");
            setSb(g.score ? String(g.score[1]) : "");
            setEditing(true);
          }}
        >
          {g.score ? "Edit" : "Enter score"}
        </button>
      )}
    </div>
  );
}

function Standings({ l, me }: { l: LeagueDetail; me?: string }) {
  if (!l.standings.length) return <p className="muted">Standings show up once the first scores are in.</p>;
  return (
    <div className="table-scroll">
      <table className="reg-table league-standings">
        <thead>
          <tr>
            <th>#</th>
            <th>Player</th>
            <th title="Games won – lost">W–L</th>
            <th title="Point difference">+/–</th>
            <th title="Points scored">Pts</th>
            <th>Nights</th>
          </tr>
        </thead>
        <tbody>
          {l.standings.map((r, i) => {
            const diff = r.pointsFor - r.pointsAgainst;
            return (
              <tr key={r.userId} className={r.userId === me ? "me" : ""}>
                <td>{i + 1}</td>
                <td>{r.name}</td>
                <td>
                  {r.wins}–{r.losses}
                </td>
                <td>{diff > 0 ? `+${diff}` : diff}</td>
                <td>{r.pointsFor}</td>
                <td>{r.nights}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">Ranked by games won, then point difference, then points scored.</p>
    </div>
  );
}

function Players({ l, call }: { l: LeagueDetail; call: Call }) {
  const { notify } = useSession();
  const [email, setEmail] = useState("");
  return (
    <div>
      {l.canManage && (
        <form
          className="row wrap"
          onSubmit={async (e) => {
            e.preventDefault();
            const out = await call<{ name: string }>("POST", "/players", { email });
            if (out.ok) {
              notify(`Added ${out.name}. We emailed them the details.`);
              setEmail("");
            }
          }}
        >
          <input type="email" required placeholder="Player's account email" aria-label="Player's account email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button type="submit" className="btn small">
            Add player
          </button>
        </form>
      )}
      {l.roster.length ? (
        <ul className="league-roster">
          {l.roster.map((r) => (
            <li key={r.userId}>
              <Link to={`/u/${encodeURIComponent(r.userId)}`}>{r.name}</Link>
              {l.canManage && (
                <button type="button" className="link small danger" onClick={() => confirm(`Remove ${r.name} from ${l.name}?`) && call("DELETE", `/players/${encodeURIComponent(r.userId)}`)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No players yet.</p>
      )}
    </div>
  );
}
