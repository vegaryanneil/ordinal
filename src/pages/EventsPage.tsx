import { Link, useSearchParams } from "../nav";
import { useVenueTime } from "../ui/venueTime";
import { courtBlockLabel, eventCourtIds } from "../engine/scheduler";
import { useStore } from "../store";
import { FollowEventButton } from "../ui/components";
import { ShareBracketButton } from "../ui/ShareBracket";
import { eventProgress, teamsOfPlayer, type EventStatus } from "../ui/helpers";

const STATUS_LABEL: Record<EventStatus, string> = { live: "In progress", upcoming: "Not started", done: "Finished" };

export function EventsPage() {
  const { state, resolver, viewer, following, followingEvents, now } = useStore();
  const venue = useVenueTime();
  // Filters live in the URL so Back, refresh and shared links keep them.
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const status = (params.get("status") ?? "all") as EventStatus | "all";

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (!v || v === "all") next.delete(k);
    else next.set(k, v);
    setParams(next, { replace: true });
  };

  // Brackets I play in or follow go first
  const myEventIds = new Set([...(viewer.role === "player" ? teamsOfPlayer(state, viewer.playerId).map((t) => t.eventId) : []), ...followingEvents]);
  const followedEventIds = new Map<string, string[]>();
  for (const p of following)
    for (const t of teamsOfPlayer(state, p)) followedEventIds.set(t.eventId, [...(followedEventIds.get(t.eventId) ?? []), state.players[p].name]);

  const rows = state.events
    .map((e) => ({ e, prog: eventProgress(resolver, e.id) }))
    .filter(({ e, prog }) => {
      if (status !== "all" && prog.status !== status) return false;
      if (!q) return true;
      const needle = q.toLowerCase();
      if (e.name.toLowerCase().includes(needle)) return true;
      // also match by player name, so you can find "the bracket Jade is in"
      return Object.values(state.teams).some((t) => t.eventId === e.id && t.name.toLowerCase().includes(needle));
    });

  const mine = rows.filter((r) => myEventIds.has(r.e.id));
  const others = rows.filter((r) => !myEventIds.has(r.e.id));

  const list = (items: typeof rows) => (
    <ul className="event-list">
      {items.map(({ e, prog }) => {
        const teamCount = Object.values(state.teams).filter((t) => t.eventId === e.id).length;
        const followers = followedEventIds.get(e.id);
        return (
          <li key={e.id} className="event-li event-share-row">
            <FollowEventButton eventId={e.id} compact />
            <Link to={`/events/${e.id}`} className="event-row">
              <div className="event-row-main">
                <strong>{e.name}</strong>
                <span className="muted small">
                  {e.formatLabel} · {teamCount} teams{venue.start(e) && ` · ${venue.start(e)}`}
                  {eventCourtIds(state, e.id) && <> · {courtBlockLabel(state, eventCourtIds(state, e.id))}</>}
                </span>
                {followers && <span className="small follow-hint">★ {followers.join(", ")}</span>}
              </div>
              <div className="event-row-side">
                {prog.status === "upcoming" && (e.paused || (e.callFrom && now < e.callFrom)) ? (
                  <span className="pill pill-ev-upcoming">{e.paused ? "Paused" : `Starts ${venue.label(e.callFrom!)}`}</span>
                ) : (
                  <span className={`pill pill-ev-${prog.status}`}>{e.paused ? "Paused" : STATUS_LABEL[prog.status]}</span>
                )}
                <div className="progress" role="img" aria-label={`${prog.done} of ${prog.total} matches played`}>
                  <div style={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 0}%` }} />
                </div>
                <span className="muted small">
                  {prog.done}/{prog.total} played{prog.onCourt ? ` · ${prog.onCourt} on court` : ""}
                </span>
              </div>
              <span className="chev" aria-hidden>
                ›
              </span>
            </Link>
            {prog.status === "live" && <ShareBracketButton eventId={e.id} compact />}
          </li>
        );
      })}
    </ul>
  );

  return (
    <section>
      <div className="page-head">
        <h1>Brackets</h1>
      </div>
      <div className="filters">
        <input
          type="search"
          placeholder="Filter by bracket or player name"
          aria-label="Filter brackets"
          value={q}
          onChange={(e) => set("q", e.target.value)}
        />
        <div className="chips" role="group" aria-label="Status">
          {(["all", "live", "upcoming", "done"] as const).map((s) => (
            <button key={s} type="button" className={`chip ${status === s ? "on" : ""}`} aria-pressed={status === s} onClick={() => set("status", s)}>
              {s === "all" ? "All" : STATUS_LABEL[s]}
            </button>
          ))}
        </div>
      </div>
      {mine.length > 0 && (
        <>
          <h2 className="section-title">Your brackets</h2>
          {list(mine)}
          <h2 className="section-title">All brackets</h2>
        </>
      )}
      {others.length ? list(others) : !mine.length && <p className="empty">No brackets match these filters.</p>}
    </section>
  );
}
