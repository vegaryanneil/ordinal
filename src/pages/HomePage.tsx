import { FlyerCard, SponsorsSection } from "../ui/promo";
import { Link } from "../nav";
import { estimateWaits } from "../engine/scheduler";
import { useStore } from "../store";
import { MatchCard, formatMinutes } from "../ui/components";
import { eventProgress, playerMatches, sortForPlayer } from "../ui/helpers";

export function HomePage() {
  const { state, resolver, viewer, following, now } = useStore();
  const onCourt = resolver
    .allMatches()
    .filter((v) => v.status === "called")
    .sort((a, b) => Number(a.courtId?.slice(1)) - Number(b.courtId?.slice(1)));
  const needsAttention = resolver.allMatches().filter((v) => ["disputed", "conflict"].includes(v.status));
  const me = viewer.role === "player" ? viewer.playerId : null;
  const myMatches = me ? sortForPlayer(playerMatches(state, resolver, me)).filter((v) => v.status !== "final" && v.status !== "waiting") : [];
  const waits = estimateWaits(state, 20, now);
  // Once play starts, live matches matter more than the flyer: move it below the brackets.
  const underway = onCourt.length > 0 || resolver.allMatches().some((v) => v.status === "final");
  const flyer = state.flyer && <FlyerCard flyer={state.flyer} tournament={state.name} compact />;

  return (
    <section>
      {/* Every page needs one main heading; signed-in players see a greeting instead. */}
      {!me && <h1 className="visually-hidden">{state.name}: live matches and brackets</h1>}
      {me && (
        <div className="card hero">
          <h1>Hi {state.players[me].name.split(" ")[0]}</h1>
          {myMatches.length ? (
            <div className="match-grid">
              {myMatches.map((v) => (
                <div key={v.def.id}>
                  <MatchCard v={v} showEvent highlightPlayer={me} />
                  {v.status === "ready" && waits.has(v.def.id) && <p className="muted small eta">Estimated start: ~{formatMinutes(waits.get(v.def.id)!)}</p>}
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">
              You have nothing scheduled right now. <Link to={`/players/${me}`}>See your brackets</Link>
            </p>
          )}
        </div>
      )}

      {viewer.role === "director" && needsAttention.length > 0 && (
        <Link to="/director" className="card alert">
          {needsAttention.length} match{needsAttention.length > 1 ? "es need" : " needs"} a director: disputes or corrected scores ›
        </Link>
      )}

      {!underway && flyer}

      <div className="page-head">
        <h2>On court now</h2>
        <Link to="/courts" className="small">
          All courts ›
        </Link>
      </div>
      {onCourt.length ? (
        <div className="match-grid">
          {onCourt.map((v) => (
            <MatchCard key={v.def.id} v={v} showEvent />
          ))}
        </div>
      ) : (
        <p className="muted">No matches on court.</p>
      )}

      <div className="page-head">
        <h2>Brackets</h2>
        <Link to="/events" className="small">
          All brackets ›
        </Link>
      </div>
      <ul className="event-list compact">
        {state.events.map((e) => {
          const p = eventProgress(resolver, e.id);
          return (
            <li key={e.id}>
              <Link to={`/events/${e.id}`} className="event-row">
                <div className="event-row-main">
                  <strong>{e.name}</strong>
                  <span className="muted small">{e.formatLabel}</span>
                </div>
                <div className="event-row-side">
                  <div className="progress">
                    <div style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} />
                  </div>
                  <span className="muted small">
                    {p.done}/{p.total}
                  </span>
                </div>
                <span className="chev" aria-hidden>
                  ›
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      {underway && flyer}

      <SponsorsSection sponsors={state.sponsors} />

      {following.length === 0 && !me && (
        <p className="muted small tip">
          Tip: tap ☆ next to any player to follow them. They'll appear under <Link to="/following">Following</Link> with their court and next match.
        </p>
      )}
    </section>
  );
}
