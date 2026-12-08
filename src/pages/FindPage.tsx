import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "../nav";
import { api, useSession } from "../session";
import type { BracketKind } from "../shared/achievements";
import { formatMoney, type ClubCard, type DiscoverDivision, type DiscoverEvent } from "../shared/api";
import { cityState, formatAddress, stateName } from "../shared/address";
import { timingOf, todayIso } from "../shared/dates";
import { ClubBadge } from "./ClubPages";

// /find — the public event finder: search every tournament by name, place, club,
// dates, bracket type and skill level; and follow clubs to hear when they open
// registration. Filters live in the URL, so a search can be shared or bookmarked.

type Res<T> = ({ ok: true } & T) | { ok: false; error: string };
type When = "upcoming" | "30" | "90" | "past" | "all";

const KINDS: { id: BracketKind; label: string }[] = [
  { id: "doubles", label: "Doubles" },
  { id: "mixed", label: "Mixed" },
  { id: "singles", label: "Singles" },
];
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

/** Skill level written in a division's name, e.g. "Mixed Doubles 3.5" → 3.5. */
const levelInName = (name: string) => {
  const m = name.match(/\b([1-7]\.\d{1,2})\b/);
  return m ? Number(m[1]) : null;
};

/**
 * Does this division suit a player rated `r`? Its eligibility limits decide when it
 * has them; otherwise a level in its name (3.5) suits ratings from half a point
 * below to just above it. Divisions with neither ("Open") suit everyone.
 */
export function divisionFits(d: DiscoverDivision, r: number): boolean {
  if (d.minRating !== null || d.maxRating !== null) return (d.minRating === null || r >= d.minRating) && (d.maxRating === null || r <= d.maxRating);
  const level = levelInName(d.name);
  return level === null || (r >= level - 0.5 && r <= level + 0.24);
}

function inWindow(e: DiscoverEvent, when: When, today: string) {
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
    d.status === "drawn" ? "Drawn" : d.status === "closed" ? "Closed" : d.spotsLeft === 0 ? "Full: waitlist" : d.spotsLeft !== null ? `${d.spotsLeft} spots left` : null,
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

function EventCard({ e, today, matching }: { e: DiscoverEvent; today: string; matching: DiscoverDivision[] }) {
  const timing = timingOf(e.startDate, e.endDate, today);
  const path = `/t/${encodeURIComponent(e.id)}`;
  const shown = matching.length ? matching : e.divisions;
  return (
    <li className="card find-card">
      <div className="find-card-head">
        <div>
          <h3>
            <Link to={path}>{e.name}</Link>
          </h3>
          <p className="muted small">{e.dates || "Dates to be announced"}</p>
          <p className="muted small find-where">
            {e.address ? (
              <>
                {e.venue && <strong>{e.venue} · </strong>}
                <span>{formatAddress(e.address)}</span>
              </>
            ) : (
              [e.venue, "Address not added yet"].filter(Boolean).join(" · ")
            )}
          </p>
        </div>
        <div className="find-card-tags">
          {timing === "in_progress" && <span className="pill pill-ev-live">In progress</span>}
          {e.registrationOpen && timing !== "completed" && <span className="pill pill-reg-open">Registration open</span>}
          {e.isDemo && <span className="pill">Demo</span>}
        </div>
      </div>
      {e.club && (
        <p className="find-club small">
          Hosted by <Link to={`/clubs/${encodeURIComponent(e.club.slug)}`}>{e.club.name}</Link>
        </p>
      )}
      {shown.length > 0 ? (
        <ul className="find-divs" aria-label="Divisions">
          {shown.slice(0, 5).map((d) => (
            <DivisionChip key={d.name} d={d} currency={e.currency} />
          ))}
          {shown.length > 5 && (
            <li className="find-more muted">
              <Link to={path}>+{shown.length - 5} more divisions</Link>
            </li>
          )}
        </ul>
      ) : (
        <p className="muted small">Divisions to be announced.</p>
      )}
      <div className="find-card-foot">
        <span className="muted small">
          {e.players} signed up{e.entryFeeCents > 0 ? ` · Entry ${formatMoney(e.entryFeeCents, e.currency)}` : ""}
        </span>
        {e.registrationOpen && timing !== "completed" ? (
          <Link to={`${path}/register`} className="btn primary small">
            Register
          </Link>
        ) : (
          <Link to={path} className="btn small">
            {timing === "completed" ? "See results" : "View"}
          </Link>
        )}
      </div>
    </li>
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
        <Link to="/login" state={{ from: "/find" }} className="btn small">
          Sign in to follow
        </Link>
      )}
    </li>
  );
}

export function FindPage() {
  const { user, notify } = useSession();
  const [params, setParams] = useSearchParams();
  const [events, setEvents] = useState<DiscoverEvent[] | null>(null);
  const [clubs, setClubs] = useState<ClubCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const today = todayIso();

  const q = params.get("q") ?? "";
  const when = (params.get("when") as When) || "upcoming";
  const kinds = (params.get("type") ?? "").split(",").filter(Boolean) as BracketKind[];
  const ratingText = params.get("rating") ?? "";
  const rating = ratingText && !Number.isNaN(Number(ratingText)) ? Number(ratingText) : null;
  const openOnly = params.get("open") === "1";
  const club = params.get("club") ?? "";
  const place = (params.get("state") ?? "").toUpperCase();
  const city = params.get("city") ?? "";

  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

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
        const matching = e.divisions.filter((d) => (!kinds.length || kinds.includes(d.kind)) && (rating === null || divisionFits(d, rating)));
        return { e, matching };
      })
      .filter(({ e, matching }) => {
        if (!inWindow(e, when, today)) return false;
        if (openOnly && !(e.registrationOpen && timingOf(e.startDate, e.endDate, today) !== "completed")) return false;
        if (club && e.club?.slug !== club) return false;
        if (place && e.address?.state !== place) return false;
        if (city && cityState(e.address).toLowerCase() !== city.toLowerCase()) return false;
        if ((kinds.length || rating !== null) && !matching.length) return false;
        const where = e.address ? [formatAddress(e.address), stateName(e.address.state)] : [];
        if (needle && ![e.name, e.venue, e.club?.name ?? "", e.dates, ...where].some((s) => s.toLowerCase().includes(needle))) return false;
        return true;
      })
      .sort((a, b) => {
        const x = a.e.startDate ?? "9999";
        const y = b.e.startDate ?? "9999";
        return when === "past" ? y.localeCompare(x) : x.localeCompare(y) || Number(a.e.isDemo) - Number(b.e.isDemo);
      });
  }, [events, q, when, kinds.join(), rating, openOnly, club, place, city, today]);

  // States and cities that have tournaments in the chosen time window, with how many.
  const places = useMemo(() => {
    const states = new Map<string, number>();
    const cities = new Map<string, { label: string; state: string; n: number }>();
    for (const e of events ?? []) {
      if (!e.address || !inWindow(e, when, today)) continue;
      states.set(e.address.state, (states.get(e.address.state) ?? 0) + 1);
      const label = cityState(e.address);
      const key = label.toLowerCase();
      const c = cities.get(key) ?? { label, state: e.address.state, n: 0 };
      c.n++;
      cities.set(key, c);
    }
    return {
      states: [...states].map(([code, n]) => ({ code, n })).sort((a, b) => stateName(a.code).localeCompare(stateName(b.code))),
      cities: [...cities.values()].sort((a, b) => a.label.localeCompare(b.label)),
    };
  }, [events, when, today]);
  const cityChoices = places.cities.filter((c) => !place || c.state === place);
  // A state or city from a shared link that has nothing in this window still shows as a choice.
  const stateChoices = place && !places.states.some((x) => x.code === place) ? [...places.states, { code: place, n: 0 }] : places.states;
  if (city && !cityChoices.some((c) => c.label.toLowerCase() === city.toLowerCase())) cityChoices.push({ label: city, state: place, n: 0 });

  const toggleFollow = async (c: ClubCard) => {
    const { data } = await api<Res<{ following: boolean; followers: number }>>("PUT", `/api/clubs/${encodeURIComponent(c.slug)}/follow`, { follow: !c.following });
    if (!data.ok) return notify(data.error);
    setClubs((cs) => cs.map((x) => (x.slug === c.slug ? { ...x, following: data.following, followers: data.followers } : x)));
    notify(data.following ? `Following ${c.name}. We'll email you when it opens registration.` : `Unfollowed ${c.name}`);
  };

  const filtersOn = !!(q || kinds.length || rating !== null || openOnly || club || place || city || when !== "upcoming");

  return (
    <section className="find">
      <div className="page-head">
        <h1>Find a tournament</h1>
        {user && (
          <Link to="/u/me" className="btn small">
            My profile
          </Link>
        )}
      </div>

      <form className="card find-filters" role="search" aria-label="Find tournaments" onSubmit={(e) => e.preventDefault()}>
        <label className="find-q">
          <span>Search</span>
          <input type="search" value={q} placeholder="Tournament, venue, address or club" onChange={(e) => set("q", e.target.value || null)} />
        </label>
        <label>
          <span>State</span>
          <select
            value={place}
            onChange={(e) => {
              const next = new URLSearchParams(params);
              if (e.target.value) next.set("state", e.target.value);
              else next.delete("state");
              // Keep the city only if it's in the new state.
              if (e.target.value && city && !city.toUpperCase().endsWith(`, ${e.target.value}`)) next.delete("city");
              setParams(next, { replace: true });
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
            value={cityChoices.find((c) => c.label.toLowerCase() === city.toLowerCase())?.label ?? ""}
            onChange={(e) => {
              const next = new URLSearchParams(params);
              const pick = cityChoices.find((c) => c.label === e.target.value);
              if (pick) {
                next.set("city", pick.label);
                next.set("state", pick.state);
              } else next.delete("city");
              setParams(next, { replace: true });
            }}
          >
            <option value="">{place ? `Any city in ${stateName(place)}` : "Any city"}</option>
            {cityChoices.map((c) => (
              <option key={c.label} value={c.label}>
                {c.label} ({c.n})
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>When</span>
          <select value={when} onChange={(e) => set("when", e.target.value === "upcoming" ? null : e.target.value)}>
            {(Object.keys(WHEN_LABEL) as When[]).map((w) => (
              <option key={w} value={w}>
                {WHEN_LABEL[w]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Your rating</span>
          <input
            type="number"
            inputMode="decimal"
            step="0.25"
            min="1"
            max="8"
            value={ratingText}
            placeholder="e.g. 3.5"
            aria-describedby="rating-help"
            onChange={(e) => set("rating", e.target.value || null)}
          />
        </label>
        {clubs.length > 0 && (
          <label>
            <span>Club</span>
            <select value={club} onChange={(e) => set("club", e.target.value || null)}>
              <option value="">Any club</option>
              {clubs.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <fieldset className="find-kinds">
          <legend>Type</legend>
          <div className="row gap">
            {KINDS.map((k) => {
              const on = kinds.includes(k.id);
              return (
                <button
                  key={k.id}
                  type="button"
                  className={`court-chip ${on ? "on" : ""}`}
                  aria-pressed={on}
                  onClick={() => set("type", (on ? kinds.filter((x) => x !== k.id) : [...kinds, k.id]).join(",") || null)}
                >
                  {k.label}
                </button>
              );
            })}
          </div>
        </fieldset>
        <label className="check-row find-open">
          <input type="checkbox" checked={openOnly} onChange={(e) => set("open", e.target.checked ? "1" : null)} /> Registration open only
        </label>
        <p id="rating-help" className="muted small find-help">
          With a rating, you&apos;ll see divisions whose skill limits include it, or whose name says a level close to it.
        </p>
      </form>

      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}

      <div className="find-results-head">
        <h2 aria-live="polite">{events ? `${results.length} ${results.length === 1 ? "tournament" : "tournaments"}` : "Loading…"}</h2>
        {filtersOn && (
          <button type="button" className="btn small ghost" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
            Clear filters
          </button>
        )}
      </div>
      {events && !results.length ? (
        <p className="empty">No tournaments match. Try a wider date range or another place, or clear the rating or type.</p>
      ) : (
        <ul className="find-list">
          {results.map(({ e, matching }) => (
            <EventCard key={e.id} e={e} today={today} matching={kinds.length || rating !== null ? matching : []} />
          ))}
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
    </section>
  );
}
