import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Link } from "../nav";
import { api, useSession } from "../session";
import type { PlayerProfile } from "../shared/api";
import { clubInitials } from "../shared/clubs";
import { FIND_PLAYERS_MAX, type FoundPlayer, type PlayerFilters } from "../shared/findPlayers";
import { photoUrl } from "../shared/photos";
import { bestRating, tierFor } from "../shared/tiers";
import { Loading } from "../ui/Loading";
import { TierPill } from "../ui/OrsBorder";
import { PlaceCard, StateOptions } from "../ui/PlaceFields";
import { profilePath } from "../ui/PlayerLink";
import { CurrentRating } from "../ui/Ratings";
import { ClubChip } from "./ClubPages";

// /players — find other players by any mix of name, club, city and state.
// The filters live in the address, so Back from a profile returns to the results.

type Found = { players: FoundPlayer[]; more: boolean };
type Res<T> = ({ ok: true } & T) | { ok: false; error: string };
const KEYS = ["name", "club", "city", "state"] as const;

function PlayerCard({ p }: { p: FoundPlayer }) {
  const tier = tierFor(bestRating(p.ratings));
  const { doubles, singles } = p.ratings;
  return (
    <li className="card player-card">
      {p.photoId ? (
        <img className="player-card-pic" src={photoUrl(p.photoId)} alt="" loading="lazy" />
      ) : (
        <span className="player-card-pic" aria-hidden>
          {clubInitials(p.name)}
        </span>
      )}
      <div className="player-card-main">
        <h3>
          <Link to={profilePath(p.id)}>{p.name}</Link>
          {p.isMe && <span className="pill pill-ready">You</span>}
        </h3>
        {p.place && <p className="muted small">{p.place}</p>}
        <p className="player-card-tags">
          <TierPill tier={tier} />
          <CurrentRating kind="doubles" tag={doubles} />
          <CurrentRating kind="singles" tag={singles} />
          {!doubles && !singles && <span className="muted small">Not rated yet</span>}
        </p>
        {p.clubs.length > 0 && (
          <p className="player-card-tags">
            {p.clubs.slice(0, 3).map((c) => (
              <ClubChip key={c.slug} club={c} />
            ))}
            {p.clubs.length > 3 && <span className="muted small">+{p.clubs.length - 3} more</span>}
          </p>
        )}
      </div>
    </li>
  );
}

export function FindPlayersPage() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const by = Object.fromEntries(KEYS.map((k) => [k, params.get(k) ?? ""])) as unknown as PlayerFilters;
  const query = new URLSearchParams(KEYS.flatMap((k) => (by[k].trim() ? [[k, by[k].trim()]] : []))).toString();
  const [found, setFound] = useState<(Found & { query: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [me, setMe] = useState<PlayerProfile | null>(null);
  const [askPlace, setAskPlace] = useState(false);

  useEffect(() => {
    if (!user) return;
    api<Res<{ profile: PlayerProfile }>>("GET", "/api/profiles/me").then(
      ({ data }) => {
        if (!data.ok) return;
        setMe(data.profile);
        setAskPlace(!data.profile.place);
      },
      () => {},
    );
  }, [user?.id]);

  useEffect(() => {
    setError(null);
    if (!user || !query) return setFound(null);
    let live = true;
    // Wait for a pause in typing, and never let a slow answer replace a newer one.
    const wait = setTimeout(() => {
      api<Res<Found>>("GET", `/api/players?${query}`).then(
        ({ data }) => live && (data.ok ? setFound({ players: data.players, more: data.more, query }) : setError(data.error)),
        () => live && setError("Can't reach the server."),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [user?.id, query]);

  const set = (k: (typeof KEYS)[number]) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const next = new URLSearchParams(params);
    if (e.target.value) next.set(k, e.target.value);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  if (user === undefined) return <Loading />;
  if (!user)
    return (
      <div className="empty">
        <h1>Find players</h1>
        <p>Sign in to search for other players.</p>
        <Link to="/login" state={{ from: "/players" }} className="btn primary">
          Sign in
        </Link>
      </div>
    );

  const n = found?.players.length ?? 0;
  return (
    <section className="find">
      <div className="page-head">
        <h1>Find players</h1>
        <Link to="/u/me" className="btn small">
          My profile
        </Link>
      </div>
      <form className="card find-filters" role="search" aria-label="Find players" onSubmit={(e) => e.preventDefault()}>
        <label className="find-q">
          <span>Name</span>
          <input type="search" value={by.name} maxLength={80} placeholder="All or part of a name" onChange={set("name")} />
        </label>
        <label>
          <span>Club</span>
          <input type="search" value={by.club} maxLength={80} placeholder="Club name" onChange={set("club")} />
        </label>
        <label>
          <span>City</span>
          <input type="search" value={by.city} maxLength={80} placeholder="City" onChange={set("city")} />
        </label>
        <label>
          <span>State</span>
          <select value={by.state} onChange={set("state")}>
            <option value="">Any state</option>
            <StateOptions />
          </select>
        </label>
      </form>

      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
      <div className="find-results-head">
        <h2 aria-live="polite">{!query ? "Who are you looking for?" : found ? (found.more ? `Closest ${FIND_PLAYERS_MAX} players` : `${n} ${n === 1 ? "player" : "players"}`) : error ? "" : "Finding players…"}</h2>
        {query && (
          <button type="button" className="btn small ghost" onClick={() => setParams({}, { replace: true })}>
            Clear filters
          </button>
        )}
      </div>
      {!query && <p className="muted">Use any filter, or mix them. Closest matches come first.</p>}
      {query && !found && !error && <Loading label="Finding players…" />}
      {query && found && n === 0 && (
        <p className="empty">No players match. Try fewer filters or a shorter name. Players with a private profile don&apos;t show here, and some haven&apos;t added a city yet.</p>
      )}
      {query && found && n > 0 && (
        <ul className="player-list" aria-busy={found.query !== query}>
          {found.players.map((p) => (
            <PlayerCard key={p.id} p={p} />
          ))}
        </ul>
      )}
      {found?.more && <p className="muted small">There are more. Add a filter to narrow it down.</p>}
      {me && askPlace && <PlaceCard profile={me} onChange={setMe} />}
    </section>
  );
}
