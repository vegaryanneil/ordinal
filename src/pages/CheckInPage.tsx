import { useVenueTime } from "../ui/venueTime";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_NO_SHOW_MINUTES } from "../engine/checkin";
import type { Id } from "../engine/types";
import { Link } from "../nav";
import { api } from "../session";
import type { CheckInCode, CheckInWaitInfo } from "../shared/api";
import { formatDateRange } from "../shared/dates";
import { useStore } from "../store";
import { EmptyState, formatMinutes, PlayerNameLink } from "../ui/components";
import { profilePath } from "../ui/PlayerLink";

// Check-in desk: mark players present, see who is holding up a ready match,
// and turn on "require check-in" so the dispatcher skips teams that aren't here.

type Filter = "missing" | "here" | "all";

export function CheckInPage() {
  const { tid, state, resolver, perform, notify, can } = useStore();
  const venue = useVenueTime();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("missing");
  const [waits, setWaits] = useState<CheckInWaitInfo[]>([]);
  const [today, setToday] = useState<CheckInCode | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const required = !!state.settings.requireCheckIn;

  const loadWaits = useCallback(() => {
    api<{ ok: boolean; waits?: CheckInWaitInfo[]; today?: CheckInCode }>("GET", `/api/tournaments/${encodeURIComponent(tid)}/checkin`)
      .then(({ data }) => {
        if (!data.ok) return;
        setWaits(data.waits ?? []);
        setToday(data.today ?? null);
      })
      .catch(() => {}); // offline: keep what's on screen
    setNow(Date.now());
  }, [tid]);
  useEffect(() => {
    if (!can("checkin")) return;
    loadWaits();
    const t = setInterval(loadWaits, 20_000);
    return () => clearInterval(t);
  }, [loadWaits, state, can]);

  // Brackets each player is in.
  const brackets = useMemo(() => {
    const out = new Map<Id, string[]>();
    for (const t of Object.values(state.teams)) {
      const ev = state.events.find((e) => e.id === t.eventId)?.name;
      if (ev) for (const p of t.playerIds) out.set(p, [...(out.get(p) ?? []), ev]);
    }
    return out;
  }, [state.teams, state.events]);

  if (!can("checkin")) return <EmptyState>Only this tournament&apos;s staff can check players in.</EmptyState>;

  // Everyone on a drawn bracket, plus people signed up for one that starts today and isn't drawn yet.
  const players: { id: Id; name: string; checkedInAt?: number | null; undrawn?: string[] }[] = [
    ...Object.values(state.players),
    ...(today?.undrawn ?? []).map((u) => ({ id: u.userId, name: u.name, checkedInAt: u.checkedInAt, undrawn: u.brackets })),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const here = players.filter((p) => p.checkedInAt).length;
  const needle = q.trim().toLowerCase();
  const shown = players.filter(
    (p) => (filter === "all" || (filter === "here") === !!p.checkedInAt) && (!needle || p.name.toLowerCase().includes(needle)),
  );

  const checkIn = async (ids: Id[], on = true) => {
    const res = await perform({ type: "checkIn", playerIds: ids, checkedIn: on });
    notify(res.ok ? (res.message ?? "Done") : res.error);
    if (res.ok) loadWaits();
  };
  const checkInUndrawn = async (p: { id: Id; name: string }, on: boolean) => {
    const { data } = await api<{ ok: boolean; error?: string; today?: CheckInCode }>("POST", `/api/tournaments/${encodeURIComponent(tid)}/checkin`, { userId: p.id, checkedIn: on });
    if (data.today) setToday(data.today);
    notify(data.ok ? `${p.name} ${on ? "checked in" : "no longer checked in"}` : (data.error ?? "Couldn't save that. Try again."));
  };
  const setSetting = async (settings: { requireCheckIn?: boolean; noShowMinutes?: number }) => {
    const res = await perform({ type: "updateSettings", settings });
    if (!res.ok) notify(res.error);
  };

  // No-show list grouped by match.
  const byMatch = new Map<Id, CheckInWaitInfo[]>();
  for (const w of waits) byMatch.set(w.matchId, [...(byMatch.get(w.matchId) ?? []), w]);
  const waitingMatches = [...byMatch.entries()].filter(([, ws]) => ws.some((w) => !state.players[w.playerId]?.checkedInAt));

  return (
    <section>
      <div className="page-head">
        <h1>Check-in</h1>
        <Link to="/director" className="small">
          ‹ {can("brackets.create") ? "Director" : "Game day"}
        </Link>
      </div>

      {today && (
        <div className="card checkin-code">
          <div>
            <h2>Today&apos;s check-in code</h2>
            <p className="muted small">
              {today.code
                ? "Post it at the desk. Players tap Check in on their tournament page and type it in. Everyone uses the same code. Each day there's a new code, and everyone checks in again."
                : `A 5-digit code shows here on days with play${today.nextDay ? `. The next one is ${formatDateRange(today.nextDay)}` : ""}.`}
            </p>
            {can("brackets.create") && (
              <Link to="/director/start-times" className="btn small">
                Set start times
              </Link>
            )}
          </div>
          {today.code && <output aria-label={`Code ${today.code.split("").join(" ")}`}>{today.code}</output>}
        </div>
      )}

      <div className="card form checkin-settings">
        <label className="toggle-row">
          <input type="checkbox" checked={required} disabled={!can("play.settings")} onChange={(e) => setSetting({ requireCheckIn: e.target.checked })} />
          <span>
            <strong>Require check-in before matches are called</strong>
            <br />
            <span className="muted small">
              {required
                ? "Auto-dispatch skips any match with someone who hasn't checked in and gives the court to the next match. You can still send a match to a court by hand."
                : "Check-ins are recorded, but matches are called whether or not players have checked in."}
            </span>
          </span>
        </label>
        {required && (
          <label className="inline-field">
            Flag as a no-show after
            <input
              type="number"
              min={1}
              max={120}
              defaultValue={state.settings.noShowMinutes ?? DEFAULT_NO_SHOW_MINUTES}
              key={`ns-${state.settings.noShowMinutes}`}
              disabled={!can("play.settings")}
              onBlur={(e) => setSetting({ noShowMinutes: Math.min(120, Math.max(1, Number(e.target.value) || DEFAULT_NO_SHOW_MINUTES)) })}
            />
            min of a match waiting on them
          </label>
        )}
        <p className="muted small">
          Players with alerts on get a reminder when their match is waiting for them to check in. They get a last call at the no-show time.
        </p>
      </div>

      <div className="stats">
        <div className="card stat">
          <span className="muted small">Checked in</span>
          <strong>
            {here} / {players.length}
          </strong>
        </div>
        <div className="card stat">
          <span className="muted small">Matches waiting on check-in</span>
          <strong>{waitingMatches.length}</strong>
        </div>
      </div>

      {waitingMatches.length > 0 && (
        <>
          <h2 className="section-title">Waiting on check-in</h2>
          <ul className="event-list checkin-waits">
            {waitingMatches.map(([matchId, ws]) => {
              const v = resolver.view(matchId);
              const ev = state.events.find((e) => e.id === v.def.eventId);
              const missing = ws.filter((w) => !state.players[w.playerId]?.checkedInAt);
              const since = Math.min(...missing.map((w) => w.since));
              const noShow = missing.some((w) => w.noShow);
              return (
                <li key={matchId} className={`card checkin-wait ${noShow ? "no-show" : ""}`}>
                  <div>
                    <strong>
                      {missing.map((w, i) => (
                        <Fragment key={w.playerId}>
                          {i > 0 && " & "}
                          <PlayerNameLink playerId={w.playerId} />
                        </Fragment>
                      ))}
                    </strong>
                    {noShow && <span className="pill pill-ev-done"> No-show</span>}
                    <br />
                    <span className="muted small">
                      <Link to={`/events/${encodeURIComponent(v.def.eventId)}?match=${encodeURIComponent(matchId)}`}>
                        {ev?.name} #{v.def.number}
                      </Link>{" "}
                      · waiting {formatMinutes((now - since) / 60_000)}
                    </span>
                  </div>
                  <button type="button" className="btn small primary" onClick={() => checkIn(missing.map((w) => w.playerId))}>
                    Check in{missing.length === 2 ? " both" : missing.length > 2 ? ` all ${missing.length}` : ""}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="muted small">
            Still no-shows? Enter the score as a forfeit from the match, or withdraw the team, so the bracket can move on.
          </p>
        </>
      )}

      <h2 className="section-title">Players</h2>
      <div className="row gap checkin-tools">
        <input type="search" placeholder="Find a player" aria-label="Find a player" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="segmented" role="group" aria-label="Show">
          {(
            [
              ["missing", `Not here (${players.length - here})`],
              ["here", `Here (${here})`],
              ["all", "All"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" className={filter === k ? "on" : ""} aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="empty">{players.length === 0 ? "No players yet. They show up here once brackets are drawn, or on the day their bracket starts." : filter === "missing" && !needle ? "Everyone is checked in." : "Nobody matches."}</p>
      ) : (
        <ul className="plain-list checkin-list">
          {shown.map((p) => (
            <li key={p.id} className="row director-row checkin-row">
              <span>
                {p.undrawn ? (
                  <Link to={profilePath(p.id)}>
                    <strong>{p.name}</strong>
                  </Link>
                ) : (
                  <PlayerNameLink playerId={p.id}>
                    <strong>{p.name}</strong>
                  </PlayerNameLink>
                )}
                <br />
                <span className="muted small">{p.undrawn ? `${p.undrawn.join(" · ")} (not drawn yet)` : (brackets.get(p.id) ?? []).join(" · ") || "No bracket"}</span>
              </span>
              {p.checkedInAt ? (
                <span className="row gap">
                  <span className="pill pill-ev-live">
                    Here · {venue.time(p.checkedInAt)}
                  </span>
                  <button type="button" className="btn small ghost" onClick={() => (p.undrawn ? checkInUndrawn(p, false) : checkIn([p.id], false))} aria-label={`Undo check-in for ${p.name}`}>
                    Undo
                  </button>
                </span>
              ) : (
                <button type="button" className="btn small primary" onClick={() => (p.undrawn ? checkInUndrawn(p, true) : checkIn([p.id]))}>
                  Check in<span className="visually-hidden"> {p.name}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {here > 0 && can("checkin.reset") && (
        <p>
          <button
            type="button"
            className="btn small ghost danger"
            onClick={async () => {
              if (!confirm("Clear every check-in for today? Check-ins already restart on their own each day.")) return;
              const res = await perform({ type: "resetCheckIns" });
              notify(res.ok ? (res.message ?? "Done") : res.error);
              if (res.ok) loadWaits();
            }}
          >
            Clear all check-ins
          </button>
        </p>
      )}
    </section>
  );
}
