import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "../nav";
import { api, useSession } from "../session";
import { formatMoney, type ClubCard, type DiscoverDivision, type DiscoverEvent } from "../shared/api";
import { cityState, formatAddress, stateName } from "../shared/address";
import { timingOf } from "../shared/dates";
import { todayAt } from "../shared/timezones";
import { ClubBadge } from "./ClubPages";
import { TournamentCard, useTournaments } from "./TournamentsPage";
import { followedTournamentIds } from "../store";
import { Loading } from "../ui/Loading";
import { spotsLeftLabel } from "../ui/SpotsLeft";
import { ActiveCard, LeagueCard, type ListRes } from "./LeaguePages";
import { allLeagues, findType, leaguePlace, matchesLeague, type FindType, type LeagueFilters } from "../shared/find";

// /find — the event finder. You first pick tournaments or leagues; the filters and
// results for that follow. Tournaments: search by name, venue, address or club, and
// follow clubs to hear when they open registration. Leagues: yours, plus every league
// in season. Filters live in the URL, so a search can be shared or bookmarked.

type Res<T> = ({ ok: true } & T) | { ok: false; error: string };
type When = "upcoming" | "30" | "90" | "past" | "all";

const WHEN_LABEL: Record<When, string> = {
  upcoming: "Upcoming and in progress",
  "30": "Next 30 days",
  "90": "Next 3 months",
  past: "Past tournaments",
  all: "Any time",
};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

function inWindow(e: DiscoverEvent, when: When) {
  const today = todayAt(e.timeZone);
  const timing = timingOf(e.startDate, e.endDate, today);
  if (when === "all") return true;
  if (when === "past") return timing === "completed";
  if (timing === "completed") return false;
  if (when === "upcoming") return true;
  if (!e.startDate) return false;
  return e.startDate <= addDays(today, when === "30" ? 30 : 90);
}

function DivisionChip({ d, currency }: { d: DiscoverDivision; currency: string }) {
  const bits = [
    d.status === "drawn" ? "Drawn" : d.status === "closed" ? "Closed" : d.spotsLeft === 0 ? "Full: waitlist" : d.spotsLeft !== null ? spotsLeftLabel(d.spotsLeft) : null,
    d.minRating !== null || d.maxRating !== null ? `Rating ${d.minRating ?? "any"}–${d.maxRating ?? "any"}` : null,
    d.minAge !== null || d.maxAge !== null ? (d.maxAge === null ? `Ages ${d.minAge}+` : `Ages ${d.minAge ?? 0}–${d.maxAge}`) : null,
    d.feeCents > 0 ? formatMoney(d.feeCents, currency) : null,
  ].filter(Boolean);
  return (
    <li className={`find-div find-div-${d.status}`}>
      <strong>{d.name}</strong>
      {bits.length > 0 && <span className="muted small"> · {bits.join(" · ")}</span>}
    </li>
  );
}

/** Under a card's counts: the first divisions with their fees, and the entry fee. */
function CardDivisions({ e }: { e: DiscoverEvent }) {
  const path = `/t/${encodeURIComponent(e.id)}`;
  if (!e.divisions.length && !e.entryFeeCents) return null;
  return (
    <div className="find-card-divs">
      {e.divisions.length > 0 && (
        <ul className="find-divs" aria-label="Divisions">
          {e.divisions.slice(0, 4).map((d) => (
            <DivisionChip key={d.name} d={d} currency={e.currency} />
          ))}
          {e.divisions.length > 4 && (
            <li className="find-more muted">
              <Link to={path}>+{e.divisions.length - 4} more</Link>
            </li>
          )}
        </ul>
      )}
      {e.entryFeeCents > 0 && <p className="muted small">Entry fee {formatMoney(e.entryFeeCents, e.currency)} per player</p>}
    </div>
  );
}

function ClubCardView({ c, onToggle }: { c: ClubCard; onToggle: (c: ClubCard) => void }) {
  const { user } = useSession();
  return (
    <li className="card find-club-card">
      <ClubBadge club={c} size={44} />
      <div className="find-club-main">
        <Link to={`/clubs/${encodeURIComponent(c.slug)}`}>
          <strong>{c.name}</strong>
        </Link>
        {c.tagline && <span className="muted small">{c.tagline}</span>}
        <span className="muted small">
          {c.upcoming} upcoming · {c.followers} {c.followers === 1 ? "follower" : "followers"}
        </span>
      </div>
      {user ? (
        <button type="button" className={`btn small ${c.following ? "" : "primary"}`} aria-pressed={c.following} onClick={() => onToggle(c)}>
          {c.following ? "Following ✓" : "Follow"}
        </button>
      ) : (
        <Link to="/login" state={{ from: "/find?type=tournaments" }} className="btn small">
          Sign in to follow
        </Link>
      )}
    </li>
  );
}

/** The filters in the address bar. */
function useFilters() {
  const [params, setParams] = useSearchParams();
  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  return { params, set };
}

/** State and city, offering only places that have something, with how many. */
function PlaceFilters({ places }: { places: { state: string; label: string }[] }) {
  const { params, set } = useFilters();
  const state = (params.get("state") ?? "").toUpperCase();
  const city = params.get("city") ?? "";
  const { states, cities } = useMemo(() => {
    const states = new Map<string, number>();
    const cities = new Map<string, { label: string; state: string; n: number }>();
    for (const p of places) {
      if (!p.state) continue;
      states.set(p.state, (states.get(p.state) ?? 0) + 1);
      if (p.label === p.state) continue; // no city given
      const c = cities.get(p.label.toLowerCase()) ?? { ...p, n: 0 };
      c.n++;
      cities.set(p.label.toLowerCase(), c);
    }
    return {
      states: [...states].map(([code, n]) => ({ code, n })).sort((a, b) => stateName(a.code).localeCompare(stateName(b.code))),
      cities: [...cities.values()].sort((a, b) => a.label.localeCompare(b.label)),
    };
  }, [places]);
  // A state or city from a shared link that has nothing right now still shows as a choice.
  const stateChoices = state && !states.some((x) => x.code === state) ? [...states, { code: state, n: 0 }] : states;
  const cityChoices = cities.filter((c) => !state || c.state === state);
  const picked = cityChoices.find((c) => c.label.toLowerCase() === city.toLowerCase());
  if (city && !picked) cityChoices.push({ label: city, state, n: 0 });
  return (
    <>
      <label>
        <span>State</span>
        <select
          value={state}
          onChange={(e) => {
            const v = e.target.value;
            // Keep the city only if it's in the new state.
            set({ state: v, ...(v && city && !city.toUpperCase().endsWith(`, ${v}`) ? { city: null } : {}) });
          }}
        >
          <option value="">Any state</option>
          {stateChoices.map((x) => (
            <option key={x.code} value={x.code}>
              {stateName(x.code)} ({x.n})
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>City</span>
        <select
          value={picked?.label ?? city}
          onChange={(e) => {
            const pick = cityChoices.find((c) => c.label === e.target.value);
            set(pick ? { city: pick.label, state: pick.state } : { city: null });
          }}
        >
          <option value="">{state ? `Any city in ${stateName(state)}` : "Any city"}</option>
          {cityChoices.map((c) => (
            <option key={c.label} value={c.label}>
              {c.label} ({c.n})
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

function ResultsHead({ title, filtersOn, type }: { title: string; filtersOn: boolean; type: FindType }) {
  const [, setParams] = useSearchParams();
  return (
    <div className="find-results-head">
      <h2 aria-live="polite">{title}</h2>
      {filtersOn && (
        <button type="button" className="btn small ghost" onClick={() => setParams({ type }, { replace: true })}>
          Clear filters
        </button>
      )}
    </div>
  );
}

export function FindPage() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const type = findType(params);
  return (
    <section className="find">
      <div className="page-head">
        <h1>Find events</h1>
        {user && (
          <Link to="/u/me" className="btn small">
            My profile
          </Link>
        )}
      </div>
      <div className="card find-type">
        <label htmlFor="find-type">
          What are you looking for? <span className="find-required">Required</span>
        </label>
        <select id="find-type" required value={type ?? ""} aria-describedby={type ? undefined : "find-type-hint"} onChange={(e) => setParams({ type: e.target.value })}>
          <option value="" disabled>
            Choose Tournaments or Leagues
          </option>
          <option value="tournaments">Tournaments</option>
          <option value="leagues">Leagues</option>
        </select>
        {!type && (
          <p id="find-type-hint" className="small">
            Pick one to see what&apos;s on and narrow it down.
          </p>
        )}
      </div>
      {type === "tournaments" && <FindTournaments />}
      {type === "leagues" && <FindLeagues />}
    </section>
  );
}

function FindLeagues() {
  const { user } = useSession();
  const { params, set } = useFilters();
  const [data, setData] = useState<ListRes | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Res<ListRes>>("GET", "/api/leagues").then(
      ({ data }) => (data.ok ? setData(data) : setError(data.error)),
      () => setError("Can't reach the server."),
    );
  }, [user?.id]);

  const all = useMemo(() => (data ? allLeagues(data.mine, data.active) : []), [data]);
  const places = useMemo(() => all.map(leaguePlace), [all]);
  const by: LeagueFilters = {
    name: params.get("q") ?? "",
    state: (params.get("state") ?? "").toUpperCase(),
    city: params.get("city") ?? "",
  };
  const results = all.filter((l) => matchesLeague(l, by));
  const filtersOn = !!(by.name || by.state || by.city);

  return (
    <>
      <form className="card find-filters" role="search" aria-label="Find leagues" onSubmit={(e) => e.preventDefault()}>
        <label className="find-q">
          <span>Name</span>
          <input type="search" value={by.name} placeholder="League name" onChange={(e) => set({ q: e.target.value })} />
        </label>
        <PlaceFilters places={places} />
      </form>

      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
      <ResultsHead type="leagues" filtersOn={filtersOn} title={data ? `${results.length} ${results.length === 1 ? "league" : "leagues"}` : "Finding leagues…"} />
      <div className="find-league-note">
        <p className="muted">Leagues in season, plus your own. To join one, ask its organizer for the invite link.</p>
        {data?.canCreate && (
          <Link className="btn small" to="/new?type=league">
            New league
          </Link>
        )}
      </div>
      {!data ? (
        !error && <Loading label="Finding leagues…" />
      ) : !results.length ? (
        <p className="empty">{filtersOn ? "No leagues match. Try another name or place." : "No leagues are in season right now."}</p>
      ) : (
        <ul className="t-card-grid find-grid">
          {results.map((l, i) => (l.mine ? <LeagueCard key={l.mine.id} l={l.mine} /> : <ActiveCard key={`${l.active.name}-${i}`} a={l.active} />))}
        </ul>
      )}
    </>
  );
}

function FindTournaments() {
  const { user, notify } = useSession();
  const { params, set } = useFilters();
  const [events, setEvents] = useState<DiscoverEvent[] | null>(null);
  // The same cards as My events (cover, your role, players by bracket), joined by id.
  const { list: summaries } = useTournaments();
  const cards = useMemo(() => new Map((summaries ?? []).map((t) => [t.id, t])), [summaries]);
  const [followed] = useState(followedTournamentIds);
  const [clubs, setClubs] = useState<ClubCard[]>([]);
  const [error, setError] = useState<string | null>(null);

  const q = params.get("q") ?? "";
  const when = (params.get("when") as When) || "upcoming";
  const openOnly = params.get("open") === "1";
  const place = (params.get("state") ?? "").toUpperCase();
  const city = params.get("city") ?? "";

  useEffect(() => {
    api<Res<{ events: DiscoverEvent[]; clubs: ClubCard[] }>>("GET", "/api/discover").then(
      ({ data }) => {
        if (!data.ok) return setError(data.error);
        setEvents(data.events);
        setClubs(data.clubs);
      },
      () => setError("Can't reach the server."),
    );
  }, [user?.id]);

  const results = useMemo(() => {
    if (!events) return [];
    const needle = q.trim().toLowerCase();
    return events
      .map((e) => {
        return { e };
      })
      .filter(({ e }) => {
        if (!inWindow(e, when)) return false;
        if (openOnly && !(e.registrationOpen && timingOf(e.startDate, e.endDate, todayAt(e.timeZone)) !== "completed")) return false;
        if (place && e.address?.state !== place) return false;
        if (city && cityState(e.address).toLowerCase() !== city.toLowerCase()) return false;
        const where = e.address ? [formatAddress(e.address), stateName(e.address.state)] : [];
        if (needle && ![e.name, e.venue, e.club?.name ?? "", e.dates, ...where].some((s) => s.toLowerCase().includes(needle))) return false;
        return true;
      })
      .sort((a, b) => {
        const x = a.e.startDate ?? "9999";
        const y = b.e.startDate ?? "9999";
        return when === "past" ? y.localeCompare(x) : x.localeCompare(y) || Number(a.e.isDemo) - Number(b.e.isDemo);
      });
  }, [events, q, when, openOnly, place, city]);

  // Places that have tournaments in the chosen time window.
  const places = useMemo(
    () => (events ?? []).flatMap((e) => (e.address && inWindow(e, when) ? [{ state: e.address.state, label: cityState(e.address) }] : [])),
    [events, when],
  );

  const toggleFollow = async (c: ClubCard) => {
    const { data } = await api<Res<{ following: boolean; followers: number }>>("PUT", `/api/clubs/${encodeURIComponent(c.slug)}/follow`, { follow: !c.following });
    if (!data.ok) return notify(data.error);
    setClubs((cs) => cs.map((x) => (x.slug === c.slug ? { ...x, following: data.following, followers: data.followers } : x)));
    notify(data.following ? `Following ${c.name}. We'll email you when it opens registration.` : `Unfollowed ${c.name}`);
  };

  const filtersOn = !!(q || openOnly || place || city || when !== "upcoming");

  return (
    <>
      <form className="card find-filters" role="search" aria-label="Find tournaments" onSubmit={(e) => e.preventDefault()}>
        <label className="find-q">
          <span>Search</span>
          <input type="search" value={q} placeholder="Tournament, venue, address or club" onChange={(e) => set({ q: e.target.value })} />
        </label>
        <PlaceFilters places={places} />
        <label className="find-when">
          <span>When</span>
          <select value={when} onChange={(e) => set({ when: e.target.value === "upcoming" ? null : e.target.value })}>
            {(Object.keys(WHEN_LABEL) as When[]).map((w) => (
              <option key={w} value={w}>
                {WHEN_LABEL[w]}
              </option>
            ))}
          </select>
        </label>
        <label className="check-row find-open">
          <input type="checkbox" checked={openOnly} onChange={(e) => set({ open: e.target.checked ? "1" : null })} /> Registration open only
        </label>
      </form>

      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}

      <ResultsHead type="tournaments" filtersOn={filtersOn} title={events && summaries ? `${results.length} ${results.length === 1 ? "tournament" : "tournaments"}` : "Finding tournaments…"} />
      {!events || !summaries ? (
        !error && <Loading label="Finding tournaments…" />
      ) : !results.length ? (
        <p className="empty">No tournaments match. Try a wider date range or another place.</p>
      ) : (
        <ul className="t-card-grid find-grid">
          {results.map(({ e }) => {
            const t = cards.get(e.id);
            return t ? (
              <TournamentCard key={e.id} t={t} timing={timingOf(e.startDate, e.endDate, todayAt(e.timeZone))} following={followed.has(e.id)} extra={<CardDivisions e={e} />} />
            ) : null;
          })}
        </ul>
      )}

      {clubs.length > 0 && (
        <section className="find-clubs" aria-labelledby="find-clubs-title">
          <h2 id="find-clubs-title">Clubs</h2>
          <p className="muted">Follow a club and we&apos;ll email you when it opens registration for a new tournament.</p>
          <ul className="find-club-list">
            {clubs.map((c) => (
              <ClubCardView key={c.slug} c={c} onToggle={toggleFollow} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
