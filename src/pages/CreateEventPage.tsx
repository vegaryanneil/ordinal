import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { Link, useSearchParams } from "../nav";
import { useSession } from "../session";
import { Loading } from "../ui/Loading";
import { NewLeagueForm } from "./LeaguePages";
import { NewTournamentForm } from "./TournamentsPage";

// /new: pick a tournament or a league, then fill in its details. The choice is in
// the address (?type=), so other pages can link straight to one; ?club= picks the host.

const TYPES = [
  { value: "tournament", label: "Tournament", about: "Brackets or pools, played over one day or a few." },
  { value: "league", label: "League", about: "A season of regular sessions, with standings." },
] as const;
type EventType = (typeof TYPES)[number]["value"];

export function CreateEventPage() {
  const { user, canCreate } = useSession();
  const [params, setParams] = useSearchParams();
  const type: EventType | null = TYPES.find((t) => t.value === params.get("type"))?.value ?? null;
  // A form stays once opened, so switching back and forth doesn't lose what was typed.
  const [opened, setOpened] = useState<EventType[]>([]);
  useEffect(() => {
    if (type) setOpened((o) => (o.includes(type) ? o : [...o, type]));
  }, [type]);

  if (user === undefined) return <Loading />;
  if (!user || !canCreate)
    return (
      <section className="auth">
        <h1>Create event</h1>
        <div className="card form">
          <p>Tournament Directors create tournaments and leagues. Applying is free, and you can do it for a new club or one already here.</p>
          <div className="row wrap gap">
            <Link className="btn primary small" to="/apply">
              Apply to be a director
            </Link>
            {!user && (
              <Link className="btn small" to="/login" state={{ from: `/new${params.size ? `?${params}` : ""}` }}>
                Sign in
              </Link>
            )}
          </div>
        </div>
      </section>
    );

  const choose = (t: EventType) => {
    const next = new URLSearchParams(params);
    next.set("type", t);
    setParams(next, { replace: true });
  };
  return (
    <section className="auth create-event">
      <h1>Create event</h1>
      <fieldset className="event-types">
        <legend>What do you want to create?</legend>
        {TYPES.map((t) => (
          <label key={t.value} className={`event-type${type === t.value ? " on" : ""}`}>
            <input type="radio" name="event-type" value={t.value} checked={type === t.value} onChange={() => choose(t.value)} />
            <span>
              <strong>{t.label}</strong>
              <span className="muted small">{t.about}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {opened.includes("tournament") && (
        <div hidden={type !== "tournament"}>
          <h2>Tournament details</h2>
          <p className="note">All fields are required. Tournament directors can update these details as needed.</p>
          <NewTournamentForm />
        </div>
      )}
      {opened.includes("league") && (
        <div hidden={type !== "league"}>
          <h2>League details</h2>
          <p className="note">
            All fields are required. Tournament directors can update these details as needed. The format can&apos;t change once a session is played, or the scoring rules once scores are in.
          </p>
          <NewLeagueForm />
        </div>
      )}
    </section>
  );
}

/** /leagues/new, from before leagues and tournaments shared a page. */
export function NewLeagueRedirect() {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set("type", "league");
  return <Navigate to={`/new?${next}`} replace />;
}
