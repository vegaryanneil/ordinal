import { useState } from "react";
import { Link } from "../nav";
import { api } from "../session";
import type { AdminDivision } from "../shared/api";
import { teamsToDraw } from "../shared/draw";
import { useStore } from "../store";
import { GroupCheck } from "../ui/BracketGrid";
import { EmptyState } from "../ui/components";
import { Loading } from "../ui/Loading";
import { useAdminDivisions } from "../ui/useAdminDivisions";
import { useVenueTime } from "../ui/venueTime";

// Every division in one list, by what's left to do. Drawing keeps you here, so the
// next one is right below; check several to draw them together.

const active = (d: AdminDivision) => d.entries.filter((e) => e.state === "active");
const confirmed = (d: AdminDivision) => active(d).filter((e) => e.confirmed);
const teams = (n: number) => `${n} ${n === 1 ? "team" : "teams"}`;
const brackets = (n: number) => `${n} ${n === 1 ? "bracket" : "brackets"}`;

export function DrawBracketsPage() {
  const { state, can, notify } = useStore();
  const venue = useVenueTime();
  const { divisions, failed, reload, base } = useAdminDivisions();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  if (!can("brackets.create")) return <EmptyState>Only this tournament&apos;s directors can draw brackets.</EmptyState>;
  if (!divisions && !failed) return <Loading label="Loading divisions…" />;

  const undrawn = (divisions ?? []).filter((d) => d.status !== "drawn");
  const ready = undrawn.filter((d) => confirmed(d).length >= teamsToDraw(d.format));
  const waiting = undrawn.filter((d) => !ready.includes(d) && d.entries.some((e) => e.state !== "withdrawn"));
  const empty = undrawn.length - ready.length - waiting.length;
  const chosen = ready.filter((d) => picked.has(d.id));

  const draw = async (ds: AdminDivision[]) => {
    const left = ds.reduce((n, d) => n + active(d).length - confirmed(d).length, 0);
    const noTime = ds.filter((d) => !d.callFrom).length;
    const ask = [
      ds.length === 1 ? `Draw ${ds[0].name} with ${teams(confirmed(ds[0]).length)}?` : `Draw these ${ds.length} brackets?\n\n${ds.map((d) => `${d.name}: ${teams(confirmed(d).length)}`).join("\n")}\n`,
      left > 0 && `${teams(left)} not confirmed will be left out.`,
      noTime > 0 && `${ds.length === 1 ? "It has" : `${noTime} of them ${noTime === 1 ? "has" : "have"}`} no start time, so matches can go on court right away.`,
      "This closes sign-ups and can't be redone.",
    ];
    if (!window.confirm(ask.filter(Boolean).join("\n"))) return;
    setBusy(true);
    const problems: string[] = [];
    for (const d of ds) {
      try {
        const { data } = await api<{ ok: boolean; error?: string }>("POST", `${base}/divisions/${encodeURIComponent(d.id)}/draw`, {});
        if (!data.ok) problems.push(`${d.name}: ${data.error ?? "couldn't be drawn"}`);
      } catch {
        problems.push(`${d.name}: no connection`);
      }
    }
    await reload();
    setPicked(new Set());
    setBusy(false);
    const done = ds.length - problems.length;
    notify([done > 0 && (ds.length === 1 ? `Drew ${ds[0].name}` : `Drew ${brackets(done)}`), ...problems].filter(Boolean).join(". "));
  };
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const seeds = (d: AdminDivision) => `/director/registration#division-${d.id}`;

  return (
    <section>
      <div className="page-head">
        <h1>Draw brackets</h1>
        <Link to="/director/new-event" className="btn small">
          + New bracket
        </Link>
      </div>
      <p className="muted">Drawing puts a division&apos;s confirmed teams into a bracket, in seed order. No sign-ups for it? Use + New bracket and type in the teams.</p>
      {failed && (
        <p className="note warn" role="alert">
          Couldn&apos;t load your divisions.{" "}
          <button type="button" className="btn small ghost" onClick={reload}>
            Try again
          </button>
        </p>
      )}

      {divisions && (
        <>
          <div className="page-head">
            <h2>Ready to draw ({ready.length})</h2>
            {ready.length > 1 && (
              <button type="button" className="btn small primary" disabled={busy} onClick={() => draw(ready)}>
                {busy ? "Drawing…" : `Draw all ${ready.length} brackets`}
              </button>
            )}
          </div>
          {ready.length === 0 ? (
            <p className="muted">{waiting.length ? "None yet. The divisions below need more confirmed teams." : state.events.length ? "Nothing left to draw." : "None yet. Divisions show up here once enough teams are confirmed."}</p>
          ) : (
            <>
              {ready.length > 1 && (
                <GroupCheck on={chosen.length === ready.length} some={chosen.length > 0} disabled={busy} label="Every division that's ready" onChange={() => setPicked(chosen.length === ready.length ? new Set() : new Set(ready.map((d) => d.id)))}>
                  Check all
                </GroupCheck>
              )}
              <ul className="event-list">
                {ready.map((d) => (
                  <li key={d.id} className={`card pick-row ${picked.has(d.id) ? "picked" : ""}`}>
                    <label className="pick-main">
                      {ready.length > 1 && <input type="checkbox" checked={picked.has(d.id)} disabled={busy} onChange={() => toggle(d.id)} />}
                      <span>
                        <strong>{d.name}</strong>
                        <br />
                        <span className="muted small">
                          {teams(confirmed(d).length)} confirmed
                          {active(d).length > confirmed(d).length && `, ${active(d).length - confirmed(d).length} not`} · {venue.start(d) || "no start time"}
                        </span>
                      </span>
                    </label>
                    <button type="button" className={`btn small ${ready.length === 1 ? "primary" : ""}`} disabled={busy} onClick={() => draw([d])}>
                      Draw bracket<span className="visually-hidden">: {d.name}</span>
                    </button>
                    <details className="pick-more small">
                      <summary>Seed order</summary>
                      <ol>
                        {confirmed(d).map((e) => (
                          <li key={e.id}>{e.members.map((m) => m.name).join(" / ")}</li>
                        ))}
                      </ol>
                      <Link to={seeds(d)} className="btn small">
                        Change seeds
                      </Link>
                    </details>
                  </li>
                ))}
              </ul>
            </>
          )}
          {chosen.length > 0 && (
            <div className="pick-bar" role="region" aria-label="Checked divisions">
              <strong>{chosen.length} checked</strong>
              <button type="button" className="btn primary" disabled={busy} onClick={() => draw(chosen)}>
                {busy ? "Drawing…" : `Draw ${brackets(chosen.length)}`}
              </button>
              <button type="button" className="btn ghost" disabled={busy} onClick={() => setPicked(new Set())}>
                Uncheck all
              </button>
            </div>
          )}

          {waiting.length > 0 && (
            <>
              <h2 className="section-title">Needs more teams ({waiting.length})</h2>
              <ul className="event-list compact">
                {waiting.map((d) => (
                  <li key={d.id} className="event-row static">
                    <div className="event-row-main">
                      <strong>{d.name}</strong>
                      <span className="muted small">
                        {confirmed(d).length} of {teamsToDraw(d.format)} confirmed teams
                      </span>
                    </div>
                    <Link to={seeds(d)} className="btn small">
                      See teams<span className="visually-hidden">: {d.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {empty > 0 && (
            <p className="muted small">
              {empty} {empty === 1 ? "division has" : "divisions have"} no sign-ups yet.
            </p>
          )}
        </>
      )}

      {state.events.length > 0 && (
        <>
          <h2 className="section-title">Drawn ({state.events.length})</h2>
          <ul className="event-list compact">
            {state.events.map((e) => (
              <li key={e.id} className="event-row static">
                <div className="event-row-main">
                  <strong>{e.name}</strong>
                  <span className="muted small">
                    {e.formatLabel} · {venue.start(e) || "no start time"}
                  </span>
                </div>
                <Link to={`/events/${encodeURIComponent(e.id)}`} className="btn small">
                  View bracket<span className="visually-hidden">: {e.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
