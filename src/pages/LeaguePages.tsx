import { Loading } from "../ui/Loading";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "../nav";
import { api, useSession } from "../session";
import { canCreateTournaments } from "../shared/permissions";
import { LEAGUE_LIMITS, nightLabel, type LeagueDetail, type LeagueGame, type LeagueNight, type LeagueSummary, type NewLeagueInput } from "../shared/league";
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
          {l.joined && <span className="pill pill-ready">You're in</span>}
          {l.status === "closed" && <span className="pill">Not taking players</span>}
        </span>
      </Link>
    </li>
  );
}

export function LeaguesPage() {
  const { user } = useSession();
  const [data, setData] = useState<{ mine: LeagueSummary[]; open: LeagueSummary[]; canCreate: boolean } | null>(null);
  useEffect(() => {
    api<Res<{ mine: LeagueSummary[]; open: LeagueSummary[]; canCreate: boolean }>>("GET", "/api/leagues").then(({ data }) => data.ok && setData(data));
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
      <p className="muted">Weekly league nights: show up, get new partners every round, and climb the season standings.</p>
      {data.mine.length > 0 && (
        <>
          <h2>Your leagues</h2>
          <ul className="league-list">
            {data.mine.map((l) => (
              <LeagueCard key={l.id} l={l} />
            ))}
          </ul>
        </>
      )}
      <h2>Open leagues</h2>
      {data.open.length ? (
        <ul className="league-list">
          {data.open.map((l) => (
            <LeagueCard key={l.id} l={l} />
          ))}
        </ul>
      ) : (
        <p className="muted">No leagues are taking players right now.</p>
      )}
    </section>
  );
}

const nextTuesday = () => {
  const d = new Date();
  d.setDate(d.getDate() + ((2 - d.getDay() + 7) % 7 || 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function NewLeaguePage() {
  const { user, siteRole, clubs } = useSession();
  const navigate = useNavigate();
  const hosts = clubs.filter((c) => c.role !== "staff");
  const siteDirector = canCreateTournaments(siteRole);
  const [club, setClub] = useState(hosts[0]?.slug ?? "");
  const [form, setForm] = useState<NewLeagueInput>({
    name: "",
    venue: "",
    city: "",
    state: "",
    schedule: "Tuesdays 6:30 PM",
    startsOn: nextTuesday(),
    weeks: 8,
    courts: 4,
    roundsPerNight: 6,
    gamesTo: 11,
    maxPlayers: 24,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (user === undefined) return <Loading />;
  if (!user || (!siteDirector && hosts.length === 0))
    return (
      <p className="empty">
        Leagues are run by clubs. <Link to="/clubs/new">Start a club</Link>, or ask a club admin to make you one of its directors.
      </p>
    );
  const set = <K extends keyof NewLeagueInput>(k: K, v: NewLeagueInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const num = (k: "weeks" | "courts" | "roundsPerNight" | "gamesTo" | "maxPlayers", label: string) => (
    <label>
      {label}
      <input type="number" required min={LEAGUE_LIMITS[k][0]} max={LEAGUE_LIMITS[k][1]} value={form[k]} onChange={(e) => set(k, Number(e.target.value))} />
    </label>
  );
  return (
    <section className="auth">
      <h1>New league</h1>
      <form
        className="card form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const { data } = await api<Res<{ id: string }>>("POST", "/api/leagues", { ...form, club: club || undefined });
          setBusy(false);
          if (!data.ok) return setError(data.error);
          navigate(`/leagues/${encodeURIComponent(data.id)}`, { replace: true });
        }}
      >
        {hosts.length > 0 && (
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
        )}
        <label>
          League name
          <input required maxLength={80} value={form.name} placeholder="Tuesday Night Mixer" onChange={(e) => set("name", e.target.value)} />
        </label>
        <label>
          Venue
          <input maxLength={80} value={form.venue} onChange={(e) => set("venue", e.target.value)} />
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
            <input maxLength={60} value={form.schedule} onChange={(e) => set("schedule", e.target.value)} />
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
        <p className="muted small">
          Each night you check in who's there and Ordinal builds the rounds: doubles with new partners every round, and sit-outs shared fairly when there are more players than
          court spots. Players enter their own scores; every game won counts toward the season standings.
        </p>
        {error && (
          <p className="note error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Creating…" : "Create league"}
        </button>
      </form>
    </section>
  );
}

export function LeaguePage() {
  const { id = "" } = useParams();
  const { user, notify } = useSession();
  const navigate = useNavigate();
  const [l, setL] = useState<LeagueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"nights" | "standings" | "players">("nights");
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

  if (error) return <p className="empty">{error}</p>;
  if (!l) return <Loading />;
  const full = l.players >= l.maxPlayers;

  return (
    <section>
      <p className="small">
        <Link to="/leagues">‹ All leagues</Link>
      </p>
      <div className="page-head">
        <div>
          <h1>{l.name}</h1>
          <p className="muted">
            {[l.schedule, where(l)].filter(Boolean).join(" · ")}
            <br />
            {l.weeks} weeks from {nightLabel(l.startsOn)} · {l.courts} courts · games to {l.gamesTo} · {l.players}/{l.maxPlayers} players
          </p>
        </div>
        <div className="row wrap">
          {user && !l.joined && l.status === "open" && (
            <button type="button" className="btn primary" disabled={full} onClick={async () => (await call("POST", "/join")).ok && notify(`You joined ${l.name}`)}>
              {full ? "League full" : "Join league"}
            </button>
          )}
          {l.joined && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => confirm(`Leave ${l.name}? Your past games stay in the standings.`) && call("POST", "/leave")}
            >
              Leave league
            </button>
          )}
          {l.canManage && (
            <>
              <button type="button" className="btn ghost" onClick={() => call("PATCH", "", { status: l.status === "open" ? "closed" : "open" })}>
                {l.status === "open" ? "Stop new sign-ups" : "Reopen sign-ups"}
              </button>
              <button
                type="button"
                className="btn ghost danger"
                onClick={async () => {
                  if (!confirm(`Delete ${l.name} and all its nights and scores? This can't be undone.`)) return;
                  const { data } = await api<Res>("DELETE", base, {});
                  if (!data.ok) return notify(data.error);
                  notify(`Deleted ${l.name}`);
                  navigate("/leagues", { replace: true });
                }}
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>
      {!user && <p className="note">Sign in to join this league.</p>}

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
    return <CheckIn l={l} initial={n.present.length ? n.present : l.roster.map((r) => r.userId)} onCancel={checkingIn ? () => setCheckingIn(false) : undefined} start={async (present) => {
      const out = await call("POST", `${path}/start`, { present });
      if (out.ok) setCheckingIn(false);
    }} />;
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

function CheckIn({ l, initial, start, onCancel }: { l: LeagueDetail; initial: string[]; start: (present: string[]) => Promise<void>; onCancel?: () => void }) {
  const [here, setHere] = useState<Set<string>>(() => new Set(initial.filter((id) => l.roster.some((r) => r.userId === id))));
  const [busy, setBusy] = useState(false);
  const games = Math.min(l.courts, Math.floor(here.size / 4));
  const sitting = here.size - games * 4;
  if (!l.roster.length) return <p className="muted small">No one has joined yet. Share this page, or add players on the Players tab.</p>;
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
              notify(`Added ${out.name}`);
              setEmail("");
            }
          }}
        >
          <input type="email" required placeholder="Player's account email" value={email} onChange={(e) => setEmail(e.target.value)} />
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
