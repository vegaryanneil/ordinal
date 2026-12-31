import { HomeRegister } from "../ui/HomeRegister";
import { useRegistrationOpen } from "../ui/useRegistrationOpen";
import { ShareBracketButton } from "../ui/ShareBracket";
import { FlyerCard, SponsorsSection } from "../ui/promo";
import { Link } from "../nav";
import { estimateWaits } from "../engine/scheduler";
import { useStore } from "../store";
import { SelfCheckInButton, useSelfCheckIns } from "../ui/SelfCheckIn";
import { MatchCard, formatMinutes } from "../ui/components";
import { eventProgress, playerMatches, sortForPlayer } from "../ui/helpers";

export function HomePage() {
  const { tid, state, resolver, viewer, can, following, now, me: account } = useStore();
  // Reload when the desk checks this player in (or clears it), or a start time moves.
  const myself = account.playerId ? state.players[account.playerId] : undefined;
  const checkIns = useSelfCheckIns(`${myself?.checkedInAt ?? ""}|${state.startDate}|${state.events.map((e) => e.callFrom ?? "").join()}`);
  const checkIn = checkIns.list.find((c) => c.tournamentId === tid);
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
  // Nothing drawn yet: signing up is the thing to do.
  const early = state.events.length === 0;
  const registering = useRegistrationOpen(tid, early);
  const flyer = state.flyer && <FlyerCard flyer={state.flyer} event={state.name} compact />;

  return (
    <section>
      {!me && <h1 className="visually-hidden">{state.name}</h1>}
      {checkIn && (
        <div className="card self-checkin-card">
          {!checkIn.checkedInAt && (
            <div>
              <h2>You play today</h2>
              <p className="muted">{checkIn.brackets.join(", ")}. Check in when you get to the venue.</p>
            </div>
          )}
          <SelfCheckInButton checkIn={checkIn} name={state.name} onDone={checkIns.update} />
        </div>
      )}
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
              You have nothing scheduled right now.{" "}
              <Link className="btn small ghost" to={`/players/${me}`}>
                See your brackets
              </Link>
            </p>
          )}
        </div>
      )}

      {can("scores.any") && needsAttention.length > 0 && (
        <Link to="/director" className="card alert">
          {needsAttention.length} match{needsAttention.length > 1 ? "es need" : " needs"} staff: disputes or corrected scores ›
        </Link>
      )}

      {early && registering && <HomeRegister tid={tid} signedIn={!!account.user} />}

      {!underway && flyer}

      {!early && (
        <>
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
        </>
      )}

      <div className="page-head">
        <h2>Brackets</h2>
        {!early && (
          <Link to="/events" className="small">
            All brackets ›
          </Link>
        )}
      </div>
      {early && <p className="muted">Brackets show up here once the director draws them.</p>}
      <ul className="event-list compact">
        {state.events.map((e) => {
          const p = eventProgress(resolver, e.id);
          return (
            <li key={e.id} className="event-share-row">
              <Link to={`/events/${e.id}`} className="event-row">
                <div className="event-row-main">
                  <strong>{e.name}</strong>
                  <span className="muted small">{e.formatLabel}</span>
                </div>
                <div className="event-row-side">
                  <div className="progress" aria-hidden>
                    <div style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} />
                  </div>
                  <span className="muted small">
                    {p.done}/{p.total} played
                  </span>
                </div>
                <span className="chev" aria-hidden>
                  ›
                </span>
              </Link>
              {p.status === "live" && <ShareBracketButton eventId={e.id} compact />}
            </li>
          );
        })}
      </ul>

      {underway && flyer}

      <SponsorsSection sponsors={state.sponsors} />

      {following.length === 0 && !me && (
        <p className="muted small tip">
          Tip: tap ☆ next to any player to follow them. They'll appear under Following with their court and next match.{" "}
          <Link className="btn small ghost" to="/following">
            Following
          </Link>
        </p>
      )}
    </section>
  );
}
