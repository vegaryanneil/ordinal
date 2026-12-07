import { Link, useSearchParams } from "../nav";
import { dispatch, estimateWaits, eventHold, formatCallFrom, priorityOrder } from "../engine/scheduler";
import { useStore } from "../store";
import { MatchCard, minutesAgo } from "../ui/components";

export function CourtsPage() {
  const { state, resolver, viewer, perform, now, notify } = useStore();
  const [params] = useSearchParams();
  const tv = params.get("tv") === "1";
  const isDirector = viewer.role === "director";

  const byCourt = new Map(Object.values(state.assignments).map((a) => [a.courtId, a]));
  const ready = resolver.allMatches().filter((v) => v.status === "ready");
  // Brackets that start later (or are paused) are listed once, not match by match.
  const queue = priorityOrder(
    state,
    ready.filter((v) => !eventHold(state, v.def.eventId, now)),
  );
  const later = state.events
    .filter((e) => eventHold(state, e.id, now))
    .map((e) => ({ e, count: ready.filter((v) => v.def.eventId === e.id).length }))
    .filter((x) => x.count > 0)
    .sort((a, b) => (a.e.paused ? 1 : 0) - (b.e.paused ? 1 : 0) || (a.e.callFrom ?? 0) - (b.e.callFrom ?? 0));
  // Dry run of the dispatcher explains why each waiting match isn't on a court yet.
  const held = new Map(dispatch(state, now).held.map((h) => [h.matchId, h.reason]));
  const waits = estimateWaits(state, 20, now);

  return (
    <section className={tv ? "tv" : ""}>
      <div className="page-head">
        <h1>Courts</h1>
        <div className="row gap">
          {isDirector && (
            <button
              type="button"
              className="btn small"
              onClick={async () => {
                const res = await perform({ type: "dispatchNow" });
                notify(res.ok ? (res.message ?? "Done") : res.error);
              }}
            >
              Fill free courts now
            </button>
          )}
          <Link className="btn small ghost" to={tv ? "/courts" : "/courts?tv=1"}>
            {tv ? "Exit TV mode" : "TV mode"}
          </Link>
        </div>
      </div>
      {isDirector && !tv && (
        <p className="muted small">
          Auto-dispatch is <strong>{state.settings.autoDispatch ? "on" : "off"}</strong>: {state.settings.autoDispatch ? "free courts are filled as soon as a score is entered" : "use “Send to court” on each match"}.
          Players get at least {state.settings.restMinutes} min rest and are never put on two courts at once.
        </p>
      )}

      <div className="court-grid">
        {state.courts.map((c) => {
          const a = byCourt.get(c.id);
          const v = a ? resolver.view(a.matchId) : undefined;
          return (
            <div key={c.id} className={`card court ${!c.available ? "off" : ""} ${v ? "busy" : ""}`}>
              <div className="court-head">
                <strong>{c.name}</strong>
                {a && <span className="muted small">called {minutesAgo(now, a.calledAt)}</span>}
                <span className="spacer" />
                {isDirector && !tv && (
                  <label className="small toggle">
                    <input type="checkbox" checked={c.available} onChange={async (e) => {
                        const res = await perform({ type: "setCourtAvailable", courtId: c.id, available: e.target.checked });
                        if (!res.ok) notify(res.error);
                      }} />
                    Open
                  </label>
                )}
              </div>
              {!c.available ? <p className="muted">Closed</p> : v ? <MatchCard v={v} showEvent /> : <p className="muted">Free</p>}
            </div>
          );
        })}
      </div>

      {!tv && (
        <>
          <h2 className="section-title">Queue ({queue.length})</h2>
          {later.length > 0 && (
            <ul className="card later-list">
              {later.map(({ e, count }) => (
                <li key={e.id}>
                  <Link to={`/events/${e.id}`}>{e.name}</Link>
                  <span className="muted small">
                    {e.paused ? "paused" : `starts ${formatCallFrom(e.callFrom!)}`} · {count} match{count === 1 ? "" : "es"} ready
                  </span>
                </li>
              ))}
            </ul>
          )}
          {queue.length === 0 && <p className="muted">No matches waiting for a court.</p>}
          <div className="match-grid">
            {queue.map((v) => (
              <div key={v.def.id}>
                <MatchCard v={v} showEvent />
                <p className="muted small eta">
                  {held.get(v.def.id) ?? "Next free court"}
                  {waits.has(v.def.id) ? ` · ~${waits.get(v.def.id)} min` : ""}
                </p>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
