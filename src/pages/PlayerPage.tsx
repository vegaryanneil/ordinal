import { Link, useParams } from "../nav";
import { estimateWaits } from "../engine/scheduler";
import { useStore } from "../store";
import { EmptyState, FollowStar, MatchCard } from "../ui/components";
import { playerEventState, playerMatches, sortForPlayer, teamsOfPlayer } from "../ui/helpers";
import { OrsExplainer, PlayerRatingBadges, useTournamentRatings } from "../ui/Ratings";

const MEDAL = { 1: "🥇 Gold", 2: "🥈 Silver", 3: "🥉 Bronze" } as const;

export function PlayerPage() {
  const { playerId = "" } = useParams();
  const { state, resolver, viewer, now } = useStore();
  const ratings = useTournamentRatings(state.id, Object.values(state.results).filter((r) => r.status === "final").length);
  const player = state.players[playerId];
  if (!player) return <EmptyState>Player not found.</EmptyState>;

  const teams = teamsOfPlayer(state, playerId);
  const ms = sortForPlayer(playerMatches(state, resolver, playerId));
  const live = ms.filter((v) => v.status !== "final" && v.status !== "waiting");
  const done = ms.filter((v) => v.status === "final");
  const waits = estimateWaits(state, 20, now);
  const isMe = viewer.role === "player" && viewer.playerId === playerId;

  return (
    <section>
      <div className="page-head">
        <h1>
          {player.name} <FollowStar playerId={playerId} />
        </h1>
        {isMe && <span className="pill pill-ready">This is you</span>}
      </div>
      {ratings[playerId] && (
        <div className="ors-player-line">
          <PlayerRatingBadges ratings={ratings[playerId]} />
          <OrsExplainer />
        </div>
      )}

      <h2 className="section-title">Brackets</h2>
      <ul className="event-list">
        {teams.map((t) => {
          const ev = state.events.find((e) => e.id === t.eventId)!;
          const st = playerEventState(state, resolver, playerId, t.eventId)!;
          const status = st.medal
            ? MEDAL[st.medal.place]
            : st.pending?.status === "called"
              ? `On ${state.courts.find((c) => c.id === st.pending!.courtId)?.name}`
              : st.pending
                ? "Up next"
                : st.eventDone
                  ? "Finished"
                  : st.played === 0
                    ? "Not started"
                    : "Waiting for next match";
          return (
            <li key={t.id}>
              {/* ?player= highlights this player's matches inside the bracket */}
              <Link to={`/events/${ev.id}?player=${playerId}`} className="event-row">
                <div className="event-row-main">
                  <strong>{ev.name}</strong>
                  <span className="small muted">
                    {t.playerIds.length > 1
                      ? `with ${t.playerIds
                          .filter((p) => p !== playerId)
                          .map((p) => state.players[p]?.name)
                          .join(", ")}`
                      : "Singles"}
                  </span>
                </div>
                <div className="event-row-side">
                  <span className="small">{status}</span>
                  <span className="muted small">Seed {t.seed}</span>
                </div>
                <span className="chev" aria-hidden>
                  ›
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      <h2 className="section-title">Now and next</h2>
      {live.length ? (
        <div className="match-grid">
          {live.map((v) => (
            <div key={v.def.id}>
              <MatchCard v={v} showEvent highlightPlayer={playerId} />
              {v.status === "ready" && waits.has(v.def.id) && <p className="muted small eta">Estimated start: ~{waits.get(v.def.id)} min</p>}
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">Nothing scheduled right now.</p>
      )}

      {done.length > 0 && (
        <>
          <h2 className="section-title">Results</h2>
          <div className="match-grid">
            {done.map((v) => (
              <MatchCard key={v.def.id} v={v} showEvent highlightPlayer={playerId} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
