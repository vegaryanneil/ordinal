import { useState, type DragEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "../nav";
import { useVenueTime } from "../ui/venueTime";
import { courtAllowed, courtBlockLabel, dispatch, estimateWaits, eventCourtIds, eventHold, priorityOrder } from "../engine/scheduler";
import { useStore } from "../store";
import { MatchCard, minutesAgo } from "../ui/components";

export function CourtsPage() {
  const { state, resolver, can, perform, now, notify } = useStore();
  const venue = useVenueTime();
  const [params] = useSearchParams();
  const tv = params.get("tv") === "1";
  const isDirector = can("courts");
  // Court board: directors and scorekeepers drag matches between courts and the queue (or tap "Move", then a court).
  const board = isDirector && !tv;
  const [dragging, setDragging] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const moving = dragging ?? picked;
  const movingCourt = moving ? state.assignments[moving]?.courtId : undefined;
  const num = (id: string) => `#${state.matches[id]?.number ?? "?"}`;
  // Which brackets are blocked to each court (shown on the court).
  const blockedHere = new Map<string, string[]>();
  for (const e of state.events) for (const id of eventCourtIds(state, e.id) ?? []) blockedHere.set(id, [...(blockedHere.get(id) ?? []), e.name]);
  const movingEvent = moving ? state.matches[moving]?.eventId : undefined;

  const done = (res: { ok: true; message?: string } | { ok: false; error: string }) => {
    setDragging(null);
    setPicked(null);
    setOver(null);
    notify(res.ok ? (res.message ?? "Done") : res.error);
  };
  const place = async (matchId: string, courtId: string) => done(await perform({ type: "placeOnCourt", matchId, courtId }));
  const toQueue = async (matchId: string) => {
    const res = await perform({ type: "unassignCourt", matchId });
    done(res.ok ? { ok: true, message: `${num(matchId)} back to the queue${state.settings.autoDispatch ? " (auto-dispatch may call it again)" : ""}` } : res);
  };
  const dropZone = (key: string, onDrop: (matchId: string) => void, enabled = true) =>
    board && enabled
      ? {
          onDragOver: (e: DragEvent) => {
            if (!dragging) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (over !== key) setOver(key);
          },
          onDragLeave: (e: DragEvent) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver((o) => (o === key ? null : o));
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            const id = e.dataTransfer.getData("text/x-ordinal-match") || dragging;
            if (id) onDrop(id);
          },
        }
      : {};
  const drag = (id: string, children: ReactNode) =>
    board ? (
      <DragItem
        id={id}
        dragging={dragging === id}
        picked={picked === id}
        onStart={() => {
          setPicked(null);
          setDragging(id);
        }}
        onEnd={() => {
          setDragging(null);
          setOver(null);
        }}
        onPick={() => setPicked((p) => (p === id ? null : id))}
      >
        {children}
      </DragItem>
    ) : (
      <>{children}</>
    );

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
      {(board || (isDirector && !tv)) && (
        <details className="court-help">
          <summary className="muted small">
            {board ? "How the court board works" : "Dispatch rules"}
            {isDirector && !tv && <> · auto-dispatch is <strong>{state.settings.autoDispatch ? "on" : "off"}</strong></>}
          </summary>
          {board && (
            <p className="muted small board-hint">
              <strong>Court board:</strong> drag a match onto a court to call it there. Drop it on a busy court to swap (or, from the queue, to send that court&apos;s match
              back to the queue). Drag a match to the queue to take it off its court. On a phone, tap <em>Move</em> and then choose a court.
            </p>
          )}
          {isDirector && !tv && (
            <p className="muted small">
              Auto-dispatch is <strong>{state.settings.autoDispatch ? "on" : "off"}</strong>: {state.settings.autoDispatch ? "free courts are filled as soon as a score is entered" : "use “Send to court” on each match"}.
              Players get at least {state.settings.restMinutes} min rest and are never put on two courts at once.
            </p>
          )}
        </details>
      )}
      {picked && (
        <div className="card pick-bar" role="status">
          Moving <strong>{num(picked)}</strong>: choose a court{movingCourt ? " or send it back to the queue" : ""}.
          {movingCourt && (
            <button type="button" className="btn small ghost" onClick={() => toQueue(picked)}>
              Back to queue
            </button>
          )}
          <button type="button" className="btn small ghost" onClick={() => setPicked(null)}>
            Cancel
          </button>
        </div>
      )}

      <div className="court-grid">
        {state.courts.map((c) => {
          const a = byCourt.get(c.id);
          const v = a ? resolver.view(a.matchId) : undefined;
          const canDrop = c.available && !!moving && movingCourt !== c.id;
          const outside = !!movingEvent && !courtAllowed(state, movingEvent, c.id);
          const dropHint = !canDrop
            ? null
            : (!a ? `Call ${num(moving!)} here` : movingCourt ? `Swap with ${num(a.matchId)}` : `Replace ${num(a.matchId)} (it goes back to the queue)`) +
              (outside ? " · outside its bracket's courts" : "");
          return (
            <div
              key={c.id}
              className={`card court ${!c.available ? "off" : ""} ${v ? "busy" : ""} ${canDrop ? "droppable" : ""} ${over === c.id && canDrop ? "drop-over" : ""}`}
              {...dropZone(c.id, (id) => place(id, c.id), c.available)}
            >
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
              {blockedHere.has(c.id) && <span className="court-block small">For {blockedHere.get(c.id)!.join(", ")}</span>}
              {!c.available ? (
                <p className="muted">Closed</p>
              ) : v ? (
                v.status === "called" ? (
                  drag(v.def.id, <MatchCard v={v} showEvent />)
                ) : (
                  <MatchCard v={v} showEvent />
                )
              ) : (
                <p className="muted">Free</p>
              )}
              {canDrop && (
                <button type="button" className={`drop-hint small ${over === c.id ? "on" : ""}`} onClick={() => picked && place(picked, c.id)} tabIndex={picked ? 0 : -1}>
                  {dropHint}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {!tv && (
        <>
          <div
            className={`queue-zone ${board && movingCourt ? "droppable" : ""} ${over === "queue" && movingCourt ? "drop-over" : ""}`}
            {...dropZone("queue", (id) => state.assignments[id] && toQueue(id), !!movingCourt)}
          >
          <h2 className="section-title">
            Queue ({queue.length}){board && movingCourt && <span className="drop-hint inline small">Drop here to take {num(moving!)} off its court</span>}
          </h2>
          {later.length > 0 && (
            <ul className="card later-list">
              {later.map(({ e, count }) => (
                <li key={e.id}>
                  <Link to={`/events/${e.id}`}>{e.name}</Link>
                  <span className="muted small">
                    {e.paused ? "paused" : `starts ${venue.long(e.callFrom!)}`} · {count} match{count === 1 ? "" : "es"} ready
                    {eventCourtIds(state, e.id) && ` · ${courtBlockLabel(state, eventCourtIds(state, e.id))}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {queue.length === 0 && <p className="muted">No matches waiting for a court.</p>}
          <div className="match-grid">
            {queue.map((v) => (
              <div key={v.def.id}>
                {drag(v.def.id, <MatchCard v={v} showEvent />)}
                <p className="muted small eta">
                  {held.get(v.def.id) ?? "Next free court"}
                  {waits.has(v.def.id) ? ` · ~${waits.get(v.def.id)} min` : ""}
                </p>
              </div>
            ))}
          </div>
          </div>
        </>
      )}
    </section>
  );
}

/** A match card that can be dragged (or picked up with "Move" on touch screens and keyboards). */
function DragItem({
  id,
  dragging,
  picked,
  onStart,
  onEnd,
  onPick,
  children,
}: {
  id: string;
  dragging: boolean;
  picked: boolean;
  onStart: () => void;
  onEnd: () => void;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={`drag-item ${dragging ? "dragging" : ""} ${picked ? "picked" : ""}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-ordinal-match", id);
        e.dataTransfer.effectAllowed = "move";
        onStart();
      }}
      onDragEnd={onEnd}
    >
      <button type="button" className="drag-handle small" aria-pressed={picked} title="Drag to a court, or tap and then choose a court" onClick={onPick}>
        <span aria-hidden>⠿</span> {picked ? "Cancel move" : "Move"}
      </button>
      {children}
    </div>
  );
}
