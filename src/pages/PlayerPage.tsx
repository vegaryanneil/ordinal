import { useTitle } from "../title";
import { useContext, useEffect, useState } from "react";
import { Link as SiteLink } from "react-router-dom";
import { Link, Navigate, TidContext, useParams } from "../nav";
import { api } from "../session";
import type { PlayerProfile } from "../shared/api";
import { Loading } from "../ui/Loading";
import { profilePath } from "../ui/PlayerLink";
import { MedalCounts } from "./ProfilePage";
import { estimateWaits } from "../engine/scheduler";
import { useStore } from "../store";
import { EmptyState, FollowStar, MatchCard, formatMinutes } from "../ui/components";
import { playerEventState, playerMatches, sortForPlayer, teamsOfPlayer } from "../ui/helpers";
import { OrsExplainer, PlayerRatingBadges } from "../ui/Ratings";

const MEDAL = { 1: "🥇 Gold", 2: "🥈 Silver", 3: "🥉 Bronze" } as const;

/** Medal count from every tournament, and a link to the full profile, when this player has a linked, public account. */
function CareerLine({ playerId }: { playerId: string }) {
  const tid = useContext(TidContext);
  const [info, setInfo] = useState<{ userId: string | null; medals: PlayerProfile["medals"] | null } | null>(null);
  useEffect(() => {
    if (!tid) return;
    api<{ ok: boolean; userId: string | null; medals: PlayerProfile["medals"] | null }>(
      "GET",
      `/api/tournaments/${encodeURIComponent(tid)}/players/${encodeURIComponent(playerId)}/profile`,
    ).then(({ data }) => setInfo(data?.ok ? { userId: data.userId, medals: data.medals } : null), () => setInfo(null));
  }, [tid, playerId]);
  if (!info?.userId) return null;
  return (
    <p className="career-line">
      <span className="muted small">All tournaments:</span> <MedalCounts medals={info.medals} always size="sm" />{" "}
      {/* Profiles live outside the tournament, so this link isn't tournament-scoped. */}
      <SiteLink className="btn small ghost" to={`/u/${encodeURIComponent(info.userId)}`}>
        Full profile and achievements
      </SiteLink>
    </p>
  );
}

export function PlayerPage() {
  const { playerId = "" } = useParams();
  const { state, resolver, viewer, now, ratings, accounts } = useStore();
  const player = state.players[playerId];
  useTitle(player ? player.name : "Player not found");
  if (!player) return <EmptyState>Player not found.</EmptyState>;

  // Someone who keeps their profile private keeps this page private too.
  const isMe = viewer.role === "player" && viewer.playerId === playerId;
  if (!isMe && !accounts) return <Loading />;
  if (!isMe && accounts?.[playerId]?.isPublic === false) return <Navigate to={profilePath(accounts[playerId].userId)} replace />;

  const teams = teamsOfPlayer(state, playerId);
  const ms = sortForPlayer(playerMatches(state, resolver, playerId));
  const live = ms.filter((v) => v.status !== "final" && v.status !== "waiting");
  const done = ms.filter((v) => v.status === "final");
  const waits = estimateWaits(state, 20, now);

  return (
    <section>
      <div className="page-head">
        <h1>
          {player.name} <FollowStar playerId={playerId} />
        </h1>
        {isMe && <span className="pill pill-ready">This is you</span>}
      </div>
      <div className="ors-player-line">
        {ratings[playerId] ? <PlayerRatingBadges ratings={ratings[playerId]} /> : <span className="muted small">Not rated yet: a rating appears after their first finished match.</span>}
        <OrsExplainer />
      </div>
      <CareerLine playerId={playerId} />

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
              {v.status === "ready" && waits.has(v.def.id) && <p className="muted small eta">Estimated start: ~{formatMinutes(waits.get(v.def.id)!)}</p>}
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
