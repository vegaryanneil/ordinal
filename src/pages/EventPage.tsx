import { useTitle } from "../title";
import { useVenueTime } from "../ui/venueTime";
import { prefersReducedMotion } from "../ui/jump";
import { EventPrizeLine } from "../ui/Prize";
import { ShareBracketButton } from "../ui/ShareBracket";
import { winnings as prizeWinnings } from "../shared/prize";
import { formatMoney } from "../shared/api";
import { Fragment, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "../nav";
import type { Resolver } from "../engine/resolve";
import { describeRules } from "../engine/scoring";
import type { MatchView, Stage, TournamentState } from "../engine/types";
import { useStore } from "../store";
import { EmptyState, EventScheduleBar, FollowEventButton, FollowTeamStar, MatchCard, TeamName } from "../ui/components";
import { eventProgress, maxWinnersRound } from "../ui/helpers";

const MEDAL = { 1: "Gold", 2: "Silver", 3: "Bronze" } as const;

export function EventPage() {
  const { eventId } = useParams();
  const { state, resolver } = useStore();
  const venue = useVenueTime();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const idx = state.events.findIndex((e) => e.id === eventId);
  const event = state.events[idx];
  useTitle(event ? event.name : "Bracket not found");
  const focusMatch = Number(params.get("match")) || undefined;
  const highlightPlayer = params.get("player") ?? undefined;

  useEffect(() => {
    if (!focusMatch) return;
    const el = document.getElementById(`match-${focusMatch}`);
    el?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [focusMatch, eventId]);

  if (!event) return <EmptyState>
        <p>That bracket doesn't exist.</p>
        <Link className="btn small ghost" to="/events">
          See all brackets
        </Link>
      </EmptyState>;

  const stages = event.stageIds.map((id) => state.stages[id]);
  const tab = params.get("tab") ?? defaultTab(stages, resolver);
  const matches = resolver.eventMatches(event.id);
  const placements = resolver.placements(event.id);
  const winnings = event.prize ? prizeWinnings(placements, event.prize.payouts) : new Map<string, number>();
  const prog = eventProgress(resolver, event.id);
  const prev = state.events[idx - 1];
  const next = state.events[idx + 1];
  const firstRules = state.matches[Object.keys(state.matches).find((k) => state.matches[k].eventId === event.id)!]?.rules;

  // Back goes to wherever you came from (the list, a player page, search...)
  // with its scroll position. Only a fresh visit (deep link) falls back to the list.
  const back = () => (location.key !== "default" ? navigate(-1) : navigate("/events"));
  // Moving between brackets replaces the history entry, so one Back press
  // always returns to where you started browsing.
  const sibling = (id: string) => `/events/${id}${highlightPlayer ? `?player=${highlightPlayer}` : ""}`;

  const setTab = (t: string) => {
    const nextParams = new URLSearchParams(params);
    nextParams.set("tab", t);
    nextParams.delete("match");
    setParams(nextParams, { replace: true });
  };

  return (
    <section>
      <div className="event-nav">
        <button type="button" className="btn ghost small" onClick={back}>
          ‹ Back
        </button>
        <span className="spacer" />
        {prev && (
          <Link className="btn ghost small" to={sibling(prev.id)} replace title={prev.name}>
            ‹ Prev bracket
          </Link>
        )}
        {next && (
          <Link className="btn ghost small" to={sibling(next.id)} replace title={next.name}>
            Next bracket ›
          </Link>
        )}
      </div>

      <div className="page-head">
        <div>
          <h1>{event.name}</h1>
          <p className="muted">
            {event.formatLabel} · {firstRules ? describeRules(firstRules) : ""} {venue.start(event) && `· ${venue.start(event)} `}· {prog.done}/{prog.total} played
          </p>
        </div>
        <div className="row gap">
          <ShareBracketButton eventId={event.id} />
          <FollowEventButton eventId={event.id} />
        </div>
      </div>

      {prog.status !== "done" && <EventScheduleBar eventId={event.id} />}

      <EventPrizeLine prize={event.prize} />

      {placements.length > 0 && (
        <div className="medals">
          {placements.map((p) => (
            <div key={`${p.place}-${p.teamId}`} className={`medal medal-${p.place}`}>
              <span className="medal-label">{MEDAL[p.place]}</span>
              <TeamName teamId={p.teamId} />
              {winnings.has(p.teamId) && <span className="medal-prize small">{formatMoney(winnings.get(p.teamId)!, event.prize!.currency)}</span>}
            </div>
          ))}
        </div>
      )}

      <div className="tabs sub" role="tablist">
        {stages.map((st) => (
          <button key={st.id} type="button" role="tab" aria-selected={tab === st.id} className={tab === st.id ? "active" : ""} onClick={() => setTab(st.id)}>
            {st.name}
          </button>
        ))}
        <button type="button" role="tab" aria-selected={tab === "teams"} className={tab === "teams" ? "active" : ""} onClick={() => setTab("teams")}>
          Teams
        </button>
      </div>

      {tab === "teams" ? (
        <TeamsTab state={state} resolver={resolver} eventId={event.id} />
      ) : (
        stages
          .filter((st) => st.id === tab)
          .map((st) =>
            st.type === "rr" ? (
              <PoolStage key={st.id} stage={st} matches={matches} focus={focusMatch} highlightPlayer={highlightPlayer} />
            ) : (
              <BracketStage key={st.id} stage={st} matches={matches} focus={focusMatch} highlightPlayer={highlightPlayer} />
            ),
          )
      )}
    </section>
  );
}

/** Open on the stage that's currently being played. */
function defaultTab(stages: Stage[], r: Resolver): string {
  for (const st of stages) {
    const ms = r.allMatches().filter((v) => v.def.stageId === st.id);
    if (ms.some((v) => !["final", "bye", "skipped"].includes(v.status) && v.status !== "waiting")) return st.id;
  }
  const started = [...stages].reverse().find((st) => r.allMatches().some((v) => v.def.stageId === st.id && v.status === "final"));
  return (started ?? stages[0]).id;
}

function PoolStage({ stage, matches, focus, highlightPlayer }: { stage: Stage; matches: MatchView[]; focus?: number; highlightPlayer?: string }) {
  const { resolver } = useStore();
  const [openWhy, setOpenWhy] = useState<string | null>(null);
  return (
    <div className="pools">
      {stage.pools!.map((pool) => {
        const st = resolver.standings(stage.id, pool.id);
        const ms = matches.filter((v) => v.def.poolId === pool.id);
        const rounds = [...new Set(ms.map((v) => v.def.round))].sort((a, b) => a - b);
        const adv = stage.advancePerPool;
        return (
          <div key={pool.id} className="pool card">
            <h2>
              {pool.name}
              {!st.complete && <span className="muted small"> · standings update live</span>}
            </h2>
            <table className="standings">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Team</th>
                  <th title="Wins – losses">W–L</th>
                  <th title="Point differential">+/-</th>
                </tr>
              </thead>
              <tbody>
                {st.rows.map((row) => {
                  const advancing = adv && row.rank <= adv;
                  const key = `${pool.id}-${row.teamId}`;
                  return (
                    <Fragment key={key}>
                      <tr className={advancing ? "advancing" : ""}>
                        <td>{row.rank}</td>
                        <td>
                          <TeamName teamId={row.teamId} />
                        </td>
                        <td>
                          {row.wins}–{row.losses}
                        </td>
                        <td>
                          {row.diff > 0 ? `+${row.diff}` : row.diff}
                          <button
                            type="button"
                            className="why-btn"
                            aria-expanded={openWhy === key}
                            aria-label="Why this position?"
                            title="Why this position?"
                            onClick={() => setOpenWhy(openWhy === key ? null : key)}
                          >
                            ?
                          </button>
                        </td>
                      </tr>
                      {openWhy === key && (
                        <tr key={`${key}-why`} className="why-row">
                          <td colSpan={4}>{row.why}</td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {adv ? <p className="muted small">Top {adv} advance to the playoff (highlighted).</p> : null}
            {rounds.map((r) => (
              <div key={r} className="round-block">
                <h3 className="round-title">Round {r}</h3>
                <div className="match-grid">
                  {ms
                    .filter((v) => v.def.round === r)
                    .map((v) => (
                      <MatchCard key={v.def.id} v={v} focused={focus === v.def.number} highlightPlayer={highlightPlayer} />
                    ))}
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function BracketStage({ stage, matches, focus, highlightPlayer }: { stage: Stage; matches: MatchView[]; focus?: number; highlightPlayer?: string }) {
  const ms = matches.filter((v) => v.def.stageId === stage.id);
  const totalW = maxWinnersRound(ms, stage.id);
  const sections: { title: string; items: MatchView[] }[] =
    stage.type === "de"
      ? [
          { title: "Main bracket", items: ms.filter((v) => v.def.bracket === "W") },
          { title: "Consolation bracket", items: ms.filter((v) => v.def.bracket === "L") },
          { title: "Finals", items: ms.filter((v) => v.def.bracket === "GF" || v.def.bracket === "GF2") },
        ]
      : [
          { title: "", items: ms.filter((v) => v.def.bracket === "W") },
          { title: "3rd place", items: ms.filter((v) => v.def.bracket === "3RD") },
        ];

  return (
    <div>
      {sections
        .filter((s) => s.items.length)
        .map((sec) => {
          const rounds = [...new Set(sec.items.map((v) => v.def.round))].sort((a, b) => a - b);
          return (
            <div key={sec.title || "main"} className="bracket-section">
              {sec.title && <h2 className="section-title">{sec.title}</h2>}
              <div className="bracket" style={{ ["--cols" as string]: rounds.length }}>
                {rounds.map((r) => {
                  const col = sec.items.filter((v) => v.def.round === r).sort((a, b) => a.def.order - b.def.order);
                  const visible = col.filter((v) => v.status !== "skipped" || sec.title === "Finals");
                  return (
                    <div key={r} className="bracket-col">
                      <h3 className="round-title">{col[0] ? roundTitle(col[0], totalW) : ""}</h3>
                      <div className="bracket-col-items">
                        {visible.map((v) =>
                          v.status === "bye" ? (
                            <div key={v.def.id} className="bye-card muted small">
                              #{v.def.number} · <TeamName teamId={v.winner} /> advances (bye)
                            </div>
                          ) : (
                            <MatchCard key={v.def.id} v={v} totalWRounds={totalW} focused={focus === v.def.number} highlightPlayer={highlightPlayer} />
                          ),
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
    </div>
  );
}

function roundTitle(v: MatchView, totalW: number) {
  const d = v.def;
  if (d.bracket === "L") return `Round ${d.round}`;
  if (d.bracket === "GF") return "Grand final";
  if (d.bracket === "GF2") return "Reset (if needed)";
  if (d.bracket === "3RD") return "";
  if (d.round === totalW) return "Final";
  if (d.round === totalW - 1) return "Semifinals";
  if (d.round === totalW - 2) return "Quarterfinals";
  return `Round ${d.round}`;
}

function TeamsTab({ state, resolver, eventId }: { state: TournamentState; resolver: Resolver; eventId: string }) {
  const teams = Object.values(state.teams)
    .filter((t) => t.eventId === eventId)
    .sort((a, b) => a.seed - b.seed);
  const ms = resolver.eventMatches(eventId);
  const placements = resolver.placements(eventId);
  return (
    <table className="standings card">
      <thead>
        <tr>
          <th>Seed</th>
          <th aria-label="Follow" />
          <th>Team</th>
          <th>Record</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {teams.map((t) => {
          const theirs = ms.filter((v) => v.status === "final" && (v.teamA === t.id || v.teamB === t.id));
          const w = theirs.filter((v) => v.winner === t.id).length;
          const live = ms.find((v) => (v.teamA === t.id || v.teamB === t.id) && ["called", "ready"].includes(v.status));
          const place = placements.find((p) => p.teamId === t.id);
          const court = live?.courtId ? state.courts.find((c) => c.id === live.courtId)?.name : undefined;
          return (
            <tr key={t.id}>
              <td>{t.seed}</td>
              <td>
                <FollowTeamStar teamId={t.id} />
              </td>
              <td>
                <TeamName teamId={t.id} />
              </td>
              <td>
                {w}–{theirs.length - w}
              </td>
              <td className="small">
                {place ? MEDAL[place.place] : court ? `On ${court} (#${live!.def.number})` : live ? `Up next (#${live.def.number})` : ""}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
