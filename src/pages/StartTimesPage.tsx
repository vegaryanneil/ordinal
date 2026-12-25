import { useCallback, useEffect, useState } from "react";
import { Link } from "../nav";
import { api } from "../session";
import type { AdminDivision, RegistrationAdmin } from "../shared/api";
import { useStore } from "../store";
import { EmptyState } from "../ui/components";
import { useVenueTime } from "../ui/venueTime";

// Every bracket's start time in one list: drawn brackets, and divisions still
// taking sign-ups (the time carries over when they're drawn).

function StartRow({ name, detail, to, value, disabled, onSave }: { name: string; detail: string; to?: string; value: number | null; disabled?: boolean; onSave: (ms: number | null) => Promise<void> }) {
  const venue = useVenueTime();
  const saved = venue.toInput(value);
  const [when, setWhen] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setWhen(saved), [saved]);
  const save = async (next: string) => {
    setBusy(true);
    await onSave(venue.fromInput(next));
    setBusy(false);
  };
  return (
    <li className="card start-row">
      <div>
        {to ? (
          <Link to={to}>
            <strong>{name}</strong>
          </Link>
        ) : (
          <strong>{name}</strong>
        )}
        <br />
        <span className="muted small">{detail}</span>
      </div>
      <form
        className="row gap wrap start-time-form"
        onSubmit={(e) => {
          e.preventDefault();
          save(when);
        }}
      >
        <input type="datetime-local" value={when} disabled={disabled || busy} onChange={(e) => setWhen(e.target.value)} aria-label={`Start time for ${name}`} />
        {when !== saved ? (
          <button type="submit" className="btn small primary" disabled={busy}>
            Save<span className="visually-hidden"> {name}</span>
          </button>
        ) : (
          value !== null &&
          !disabled && (
            <button type="button" className="btn small ghost" disabled={busy} onClick={() => save("")}>
              Clear<span className="visually-hidden"> {name}</span>
            </button>
          )
        )}
      </form>
    </li>
  );
}

export function StartTimesPage() {
  const { tid, state, perform, notify, can } = useStore();
  const venue = useVenueTime();
  const [divisions, setDivisions] = useState<AdminDivision[]>([]);
  const base = `/api/tournaments/${encodeURIComponent(tid)}/registration`;
  const desk = can("registration.desk");
  const load = useCallback(async () => {
    if (!desk) return;
    const { data } = await api<{ ok: boolean } & Partial<RegistrationAdmin>>("GET", `${base}/admin`);
    if (data.divisions) setDivisions(data.divisions.filter((d) => d.status !== "drawn"));
  }, [base, desk]);
  useEffect(() => {
    load().catch(() => {}); // offline: drawn brackets still show
  }, [load, state.events.length]);

  if (!can("brackets.create")) return <EmptyState>Only this tournament&apos;s staff can set start times.</EmptyState>;

  const done = (name: string, ms: number | null) => (ms ? `${name} starts ${venue.label(ms)}` : `${name} has no start time`);
  const unset = [...state.events, ...divisions].filter((b) => !b.callFrom).length;

  return (
    <section>
      <div className="page-head">
        <h1>Start times</h1>
        <Link to="/director" className="small">
          ‹ Director
        </Link>
      </div>
      <p className="muted">Matches aren&apos;t called before a bracket&apos;s start time, and its players can check in that day.</p>
      <p>
        <strong>Times are in {venue.name}</strong>, where the tournament is played.{" "}
        {can("tournament.edit") && (
          <Link to="/director/settings" className="btn small ghost">
            Change time zone
          </Link>
        )}
      </p>
      {unset > 0 && (
        <p className="note warn" role="status">
          {unset === 1 ? "1 bracket has" : `${unset} brackets have`} no start time. Matches can be called right away, and players can check in on any day of the tournament.
        </p>
      )}

      {state.events.length > 0 && (
        <>
          <h2 className="section-title">Brackets</h2>
          <ul className="event-list">
            {state.events.map((e) => (
              <StartRow
                key={e.id}
                name={e.name}
                detail={e.formatLabel}
                to={`/events/${encodeURIComponent(e.id)}`}
                value={e.callFrom ?? null}
                onSave={async (ms) => {
                  const res = await perform({ type: "setEventSchedule", eventId: e.id, callFrom: ms });
                  notify(res.ok ? done(e.name, ms) : res.error);
                }}
              />
            ))}
          </ul>
        </>
      )}
      {divisions.length > 0 && (
        <>
          <h2 className="section-title">Not drawn yet</h2>
          {!can("registration.setup") && <p className="muted small">Only the Tournament Director can change these before the draw.</p>}
          <ul className="event-list">
            {divisions.map((d) => (
              <StartRow
                key={d.id}
                name={d.name}
                detail={d.formatLabel}
                value={d.callFrom}
                disabled={!can("registration.setup")}
                onSave={async (ms) => {
                  const { data } = await api<{ ok: boolean; error?: string }>("PATCH", `${base}/divisions/${encodeURIComponent(d.id)}`, { callFrom: ms });
                  notify(data.ok ? done(d.name, ms) : (data.error ?? "Couldn't save that. Try again."));
                  if (data.ok) await load();
                }}
              />
            ))}
          </ul>
        </>
      )}
      {!state.events.length && !divisions.length && <EmptyState>No brackets yet. Add one, or set up registration, then come back to set the times.</EmptyState>}
    </section>
  );
}
