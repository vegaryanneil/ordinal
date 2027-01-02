import { PlayerRatingTag } from "./Ratings";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, tpath, useTid } from "../nav";
import { profilePath } from "./PlayerLink";
import { canScore } from "../engine/actions";
import { describeSource } from "../engine/resolve";
import { useVenueTime } from "./venueTime";
import { courtAllowed, courtBlockLabel, eventCourtIds, freeCourts } from "../engine/scheduler";
import { describeRules, validateMatch } from "../engine/scoring";
import { BYE, type GameScore, type Id, type MatchStatus, type MatchView, type Resolved, type SlotSource } from "../engine/types";
import { useStore, type PerformResult } from "../store";
import type { ClientAction } from "../shared/api";

const STATUS_TEXT: Record<MatchStatus, string> = {
  waiting: "Waiting",
  ready: "Up next",
  called: "On court",
  awaiting_confirm: "Needs confirmation",
  disputed: "Disputed",
  final: "Final",
  bye: "Bye",
  skipped: "Not needed",
  conflict: "Needs fixing",
};

export function StatusPill({ status }: { status: MatchStatus }) {
  return <span className={`pill pill-${status}`}>{STATUS_TEXT[status]}</span>;
}

export function FollowStar({ playerId }: { playerId: Id }) {
  const { following, toggleFollow, state } = useStore();
  const on = following.includes(playerId);
  return (
    <button
      type="button"
      className={`star ${on ? "on" : ""}`}
      aria-pressed={on}
      aria-label={`${on ? "Unfollow" : "Follow"} ${state.players[playerId]?.name}`}
      title={on ? "Following" : "Follow"}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleFollow(playerId);
      }}
    >
      {on ? "★" : "☆"}
    </button>
  );
}

/** Follow or unfollow a bracket on this device. */
export function FollowEventButton({ eventId, compact, name: nameProp }: { eventId: Id; compact?: boolean; name?: string }) {
  const { followingEvents, toggleFollowEvent, state, notify } = useStore();
  const on = followingEvents.includes(eventId);
  const name = nameProp ?? state.events.find((e) => e.id === eventId)?.name ?? "bracket";
  return (
    <button
      type="button"
      className={compact ? `star ${on ? "on" : ""}` : `btn small ${on ? "" : "primary"} follow-btn`}
      aria-pressed={on}
      // The name starts with the visible words, so voice control ("click Follow bracket") works (WCAG 2.5.3).
      aria-label={compact ? `${on ? "Unfollow" : "Follow"} ${name}` : `${on ? "Following" : "Follow bracket"}: ${name}`}
      title={on ? "Following this bracket" : "Follow this bracket"}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleFollowEvent(eventId);
        if (!on && !compact) notify(`Following ${name}. It's on your Following page.`, "/following");
      }}
    >
      {compact ? (on ? "★" : "☆") : on ? "★ Following" : "☆ Follow bracket"}
    </button>
  );
}

/** Follow both players of a team at once. */
export function FollowTeamStar({ teamId }: { teamId: Id }) {
  const { following, followMany, state } = useStore();
  const team = state.teams[teamId];
  if (!team) return null;
  const on = team.playerIds.every((p) => following.includes(p));
  return (
    <button
      type="button"
      className={`star ${on ? "on" : ""}`}
      aria-pressed={on}
      aria-label={`${on ? "Unfollow" : "Follow"} ${team.name}`}
      title={on ? "Following" : "Follow this team"}
      onClick={() => followMany(team.playerIds, [], !on)}
    >
      {on ? "★" : "☆"}
    </button>
  );
}

/** Where a player's name goes: their ORS profile, or their page in this tournament if they have no account. */
export function usePlayerPath() {
  const { accounts } = useStore();
  return (playerId: Id) => (accounts?.[playerId] ? profilePath(accounts[playerId].userId) : `/players/${encodeURIComponent(playerId)}`);
}

/** A player's name (or whatever stands for it) as a link to their profile. */
export function PlayerNameLink({ playerId, className, children }: { playerId: Id; className?: string; children?: ReactNode }) {
  const { state } = useStore();
  const path = usePlayerPath();
  const tid = useTid();
  // The profile offers a way back to this player's matches here.
  const matches = tpath(tid, `/players/${encodeURIComponent(playerId)}`);
  return (
    <Link to={path(playerId)} state={{ matches }} className={className}>
      {children ?? state.players[playerId]?.name ?? playerId}
    </Link>
  );
}

/** Team name where each player is a link to their profile. */
export function TeamName({ teamId, fallback }: { teamId: Resolved; fallback?: string }) {
  const { state, following, viewer, ratings } = useStore();
  if (teamId === BYE) return <span className="muted">Bye</span>;
  const team = teamId ? state.teams[teamId] : undefined;
  if (!team) return <span className="muted">{fallback ?? "TBD"}</span>;
  return (
    <span className="team-name">
      {team.playerIds.map((p, i) => {
        const me = viewer.role === "player" && viewer.playerId === p;
        return (
          <Fragment key={p}>
            {i > 0 && <span className="muted"> / </span>}
            <PlayerNameLink playerId={p} className={`player-link ${following.includes(p) ? "followed" : ""} ${me ? "me" : ""}`} />
            <PlayerRatingTag ratings={ratings[p]} kind={team.playerIds.length >= 2 ? "doubles" : "singles"} />
          </Fragment>
        );
      })}
    </span>
  );
}

/** "45 min", "1 h 5 min", "3 h", "2 d 4 h". */
export function formatMinutes(mins: number) {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

export function minutesAgo(now: number, t: number) {
  const m = Math.max(0, Math.round((now - t) / 60_000));
  return m === 0 ? "just now" : `${formatMinutes(m)} ago`;
}

export function roundLabel(v: MatchView, totalWRounds?: number): string {
  const d = v.def;
  switch (d.bracket) {
    case "POOL":
      return `Round ${d.round}`;
    case "L":
      return `Consolation R${d.round}`;
    case "GF":
      return "Grand final";
    case "GF2":
      return "Grand final (reset)";
    case "3RD":
      return "3rd place";
    case "W":
      if (totalWRounds && d.round === totalWRounds) return "Final";
      if (totalWRounds && d.round === totalWRounds - 1) return "Semifinal";
      if (totalWRounds && d.round === totalWRounds - 2) return "Quarterfinal";
      return `Round ${d.round}`;
  }
}

function SlotLine({ v, side, highlight }: { v: MatchView; side: 0 | 1; highlight: boolean }) {
  const { state } = useStore();
  const team = side === 0 ? v.teamA : v.teamB;
  const src: SlotSource = side === 0 ? v.def.a : v.def.b;
  const won = v.status === "final" && v.winner === team;
  const showSource = src.kind !== "team" && src.kind !== "bye";
  const games = v.result?.games ?? [];
  return (
    <div className={`slot ${won ? "won" : ""} ${highlight ? "hl" : ""}`}>
      <div className="slot-name">
        <TeamName teamId={team} fallback={describeSource(state, src)} />
        {showSource && team && team !== BYE && <span className="source">{describeSource(state, src)}</span>}
      </div>
      <div className="slot-scores">
        {games.map((g, i) => (
          <span key={i} className={`score ${g[side] > g[1 - side] ? "g-won" : ""}`}>
            {g[side]}
          </span>
        ))}
        {won && <span className="check" aria-label="winner">✓</span>}
      </div>
    </div>
  );
}

export function MatchCard({
  v,
  showEvent,
  totalWRounds,
  highlightPlayer,
  focused,
}: {
  v: MatchView;
  showEvent?: boolean;
  totalWRounds?: number;
  highlightPlayer?: Id;
  focused?: boolean;
}) {
  const { state, actor, perform, notify, now, can } = useStore();
  const venue = useVenueTime();
  const [scoring, setScoring] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  totalWRounds ??= Math.max(
    0,
    ...Object.values(state.matches)
      .filter((m) => m.stageId === v.def.stageId && m.bracket === "W")
      .map((m) => m.round),
  );
  const court = v.courtId ? state.courts.find((c) => c.id === v.courtId) : undefined;
  const event = state.events.find((e) => e.id === v.def.eventId);
  // Ready but its bracket hasn't started (or is paused): say when, not "Up next".
  const scheduled = event?.paused ? "Paused" : event?.callFrom && now < event.callFrom ? venue.label(event.callFrom) : null;
  const isDirector = actor?.role === "director";
  const mine = actor?.role === "player" && canScore(state, v.def.id, actor);
  const r = v.result;
  const submittedByMyTeam =
    actor?.role === "player" && r?.submittedByPlayerId
      ? [r.teamA, r.teamB].some((t) => state.teams[t]?.playerIds.includes(actor.playerId) && state.teams[t]?.playerIds.includes(r.submittedByPlayerId!))
      : false;
  const hasPlayer = (t: Resolved) => !!(highlightPlayer && t && t !== BYE && state.teams[t]?.playerIds.includes(highlightPlayer));

  const [busy, setBusy] = useState(false);
  const run = async (action: ClientAction, okText?: string): Promise<PerformResult> => {
    setBusy(true);
    const res = await perform(action);
    setBusy(false);
    if (!res.ok) {
      setErr(res.error);
      return res;
    }
    setErr(null);
    if (okText) notify(okText);
    return res;
  };

  const canEnter =
    (isDirector && v.teamA && v.teamB && v.teamA !== BYE && v.teamB !== BYE && v.status !== "skipped") ||
    (mine && (v.status === "ready" || v.status === "called"));

  return (
    <article className={`match ${focused ? "focused" : ""}`} id={`match-${v.def.number}`}>
      <header className="match-head">
        <span className="match-num">#{v.def.number}</span>
        <span className="muted">{roundLabel(v, totalWRounds)}</span>
        {showEvent && event && (
          <Link className="event-link" to={`/events/${event.id}?match=${v.def.number}`}>
            {event.name}
          </Link>
        )}
        <span className="spacer" />
        {court && <span className="court-tag">{court.name}</span>}
        {v.status === "ready" && scheduled ? <span className="pill pill-waiting">{scheduled}</span> : <StatusPill status={v.status} />}
      </header>
      <SlotLine v={v} side={0} highlight={hasPlayer(v.teamA)} />
      <SlotLine v={v} side={1} highlight={hasPlayer(v.teamB)} />

      {r && v.status === "awaiting_confirm" && (
        <p className="note">
          Entered by {r.submittedBy} {minutesAgo(now, r.submittedAt)}. Auto-confirms in{" "}
          {formatMinutes(state.settings.autoConfirmMinutes - (now - r.submittedAt) / 60_000)} unless disputed.
        </p>
      )}
      {r && v.status === "disputed" && <p className="note warn">Disputed: {r.note}. A director will sort it out.</p>}
      {v.status === "conflict" && (
        <p className="note warn">
          A score was recorded here, but an earlier result was corrected and the teams changed. A director needs to clear or re-enter it.
        </p>
      )}
      {r && v.status === "final" && r.confirmedBy && <p className="note subtle">Confirmed by {r.confirmedBy}</p>}

      {(canEnter || isDirector || mine) && (
        <div className="match-actions">
          {canEnter && (
            <button type="button" className="btn small primary" onClick={() => setScoring(true)}>
              {r ? "Edit score" : "Enter score"}
            </button>
          )}
          {(v.status === "awaiting_confirm" || v.status === "disputed") && actor && (isDirector || (mine && !submittedByMyTeam)) && (
            <button type="button" className="btn small" disabled={busy} onClick={() => run({ type: "confirmScore", matchId: v.def.id }, `#${v.def.number} confirmed`)}>
              Confirm score
            </button>
          )}
          {v.status === "awaiting_confirm" && mine && !submittedByMyTeam && actor && (
            <button
              type="button"
              className="btn small danger"
              onClick={() => {
                const note = window.prompt("What's wrong with this score?") ?? "";
                run({ type: "disputeScore", matchId: v.def.id, note }, "Sent to the director");
              }}
            >
              Dispute
            </button>
          )}
          {isDirector && (v.status === "conflict" || v.status === "final" || v.status === "disputed") && (
            <button type="button" className="btn small ghost" disabled={busy} onClick={() => run({ type: "clearResult", matchId: v.def.id })}>
              Clear score
            </button>
          )}
          {can("courts") && v.status === "ready" && (
            <CourtPicker
              onPick={(courtId) => run({ type: "assignCourt", matchId: v.def.id, courtId })}
              courts={freeCourts(state)
                .map((c) => ({ id: c.id, name: c.name, outside: !courtAllowed(state, v.def.eventId, c.id) }))
                .sort((a, b) => Number(a.outside) - Number(b.outside))}
            />
          )}
          {can("courts") && v.status === "called" && (
            <button type="button" className="btn small ghost" disabled={busy} onClick={() => run({ type: "unassignCourt", matchId: v.def.id })}>
              Take off court
            </button>
          )}
        </div>
      )}
      {err && <p className="note error" role="alert">{err}</p>}
      {scoring && (
        <ScoreDialog
          v={v}
          onClose={() => setScoring(false)}
          onSubmit={async (games) => {
            if (!actor) return "Sign in first.";
            const res = await perform({ type: "submitScore", matchId: v.def.id, games });
            if (!res.ok) return res.error;
            notify(actor.role === "director" ? `#${v.def.number} is final` : `#${v.def.number} sent to the other team to confirm`);
            return null;
          }}
        />
      )}
    </article>
  );
}

function CourtPicker({ courts, onPick }: { courts: { id: Id; name: string; outside?: boolean }[]; onPick: (id: Id) => void }) {
  if (!courts.length) return <span className="muted small">No free courts</span>;
  return (
    <select
      className="btn small"
      aria-label="Send to court"
      value=""
      onChange={(e) => {
        if (e.target.value) onPick(e.target.value);
      }}
    >
      <option value="">Send to court…</option>
      {courts.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
          {c.outside ? " (outside this bracket's courts)" : ""}
        </option>
      ))}
    </select>
  );
}

/** How long the score box takes to close (matches .modal-backdrop.closing in styles.css). */
const CLOSE_MS = 150;

export function ScoreDialog({
  v,
  onClose,
  onSubmit,
}: {
  v: MatchView;
  onClose: () => void;
  onSubmit: (g: GameScore[]) => Promise<string | null>;
}) {
  const { state } = useStore();
  const rules = v.def.rules;
  const maxGames = rules.gamesToWin * 2 - 1;
  const initial: string[][] = v.result ? v.result.games.map((g) => g.map(String)) : [["", ""]];
  const [rows, setRows] = useState<string[][]>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dialog = useRef<HTMLDivElement>(null);
  // Read on the first render, before the score field auto-focuses: this is the button that opened us.
  const opener = useRef(document.activeElement as HTMLElement | null);
  const [closing, setClosing] = useState(false);
  const onCloseNow = useRef(onClose);
  onCloseNow.current = onClose;
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  const close = useRef(() => {
    if (closeTimer.current) return;
    setClosing(true);
    closeTimer.current = setTimeout(() => onCloseNow.current(), CLOSE_MS);
  });
  useEffect(() => {
    // Keep Tab inside the dialog, and put focus back where it was when it closes.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close.current();
      if (e.key !== "Tab" || !dialog.current) return;
      const items = [...dialog.current.querySelectorAll<HTMLElement>("input, button, select, textarea, a[href]")].filter(
        (el) => !(el as HTMLButtonElement).disabled,
      );
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    const back = opener.current;
    return () => {
      window.removeEventListener("keydown", onKey);
      back?.focus?.();
    };
  }, []);

  const games: GameScore[] = rows.filter((r) => r[0] !== "" || r[1] !== "").map((r) => [Number(r[0]), Number(r[1])]);
  const live = games.length ? validateMatch(games, rules) : null;
  const decided = (() => {
    let a = 0,
      b = 0;
    for (const [x, y] of games) x > y ? a++ : b++;
    return a >= rules.gamesToWin || b >= rules.gamesToWin;
  })();

  const name = (t: Resolved) => (t && t !== BYE ? state.teams[t]?.name : "TBD");

  return (
    <div className={`modal-backdrop ${closing ? "closing" : ""}`} onClick={() => close.current()}>
      <div ref={dialog} className="modal" role="dialog" aria-modal="true" aria-labelledby="score-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="score-title">Score for #{v.def.number}</h2>
        <p className="muted small">{describeRules(rules)}</p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            const problem = await onSubmit(games);
            if (!problem) return close.current();
            setError(problem);
            setSaving(false);
          }}
        >
          <table className="score-table">
            <thead>
              <tr>
                <th />
                {rows.map((_, i) => (
                  <th key={i}>Game {i + 1}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[0, 1].map((side) => (
                <tr key={side}>
                  <th scope="row">{name(side === 0 ? v.teamA : v.teamB)}</th>
                  {rows.map((row, gi) => (
                    <td key={gi}>
                      <input
                        inputMode="numeric"
                        pattern="[0-9]*"
                        autoFocus={gi === 0 && side === 0}
                        aria-label={`Game ${gi + 1}, ${name(side === 0 ? v.teamA : v.teamB)}`}
                        value={row[side]}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, "").slice(0, 2);
                          setRows((rs) => rs.map((r, i) => (i === gi ? (side === 0 ? [val, r[1]] : [r[0], val]) : r)));
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length < maxGames && !decided && (
            <button type="button" className="btn small ghost" onClick={() => setRows((r) => [...r, ["", ""]])}>
              + Add game
            </button>
          )}
          {(error || (live && decided)) && <p className="note error" role="alert">
              {error ?? live}
            </p>}
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={() => close.current()}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={!games.length || saving}>
              {saving ? "Saving…" : "Save score"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Pick a court block: tap courts on/off. Nothing picked = any court. */
export function CourtBlockPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { state } = useStore();
  const on = new Set(value);
  const toggle = (id: string) => onChange(state.courts.filter((c) => (c.id === id ? !on.has(id) : on.has(c.id))).map((c) => c.id));
  return (
    <div className="court-picker" role="group" aria-label="Courts">
      {state.courts.map((c) => (
        <button key={c.id} type="button" className={`court-chip ${on.has(c.id) ? "on" : ""}`} aria-pressed={on.has(c.id)} onClick={() => toggle(c.id)}>
          {c.name.replace(/^Court\s+/i, "")}
        </button>
      ))}
      <button type="button" className="btn small ghost" onClick={() => onChange([])} disabled={!value.length}>
        Any court
      </button>
    </div>
  );
}

/**
 * When an event's matches may go on court, with director controls
 * (start now, pause, change time). Shown at the top of a bracket.
 */
export function EventScheduleBar({ eventId }: { eventId: string }) {
  const { state, now, can, perform, notify } = useStore();
  const venue = useVenueTime();
  const event = state.events.find((e) => e.id === eventId);
  const [editing, setEditing] = useState(false);
  const [when, setWhen] = useState("");
  const [editingCourts, setEditingCourts] = useState(false);
  const [courts, setCourts] = useState<string[]>([]);
  if (!event) return null;
  const isDirector = can("brackets.create");
  const waiting = !!event.callFrom && now < event.callFrom;
  const block = eventCourtIds(state, eventId);
  if (!event.paused && !waiting && !block && !isDirector) return null;

  const run = async (change: { startNow?: boolean; callFrom?: number | null; paused?: boolean; courtIds?: string[] | null }, done: string) => {
    const res = await perform({ type: "setEventSchedule", eventId, ...change });
    notify(res.ok ? done : res.error);
    if (res.ok) {
      setEditing(false);
      setEditingCourts(false);
    }
  };

  return (
    <div className={`card schedule-bar ${event.paused ? "paused" : waiting ? "waiting" : ""}`}>
      <span>
        {event.paused ? (
          <>
            <strong>Paused.</strong> No matches are called to courts until the director resumes.
          </>
        ) : waiting ? (
          <>
            <strong>Starts {venue.long(event.callFrom!)}.</strong> Matches are called to courts from then on.
          </>
        ) : (
          <span className="muted">Matches are called to courts as they're ready.</span>
        )}
      </span>
      {isDirector && !editing && (
        <span className="row gap wrap">
          {(waiting || event.paused) && (
            <button type="button" className="btn small primary" onClick={() => run(waiting ? { startNow: true } : { paused: false }, `${event.name} started`)}>
              Start now
            </button>
          )}
          {!event.paused && (
            <button type="button" className="btn small ghost" onClick={() => run({ paused: true }, `${event.name} paused`)}>
              Pause
            </button>
          )}
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              setWhen(venue.toInput(event.callFrom));
              setEditing(true);
            }}
          >
            {event.callFrom ? "Change time" : "Set start time"}
          </button>
        </span>
      )}
      <div className="schedule-courts">
        <span>
          <strong>{block ? courtBlockLabel(state, block) : "Any court"}.</strong>{" "}
          <span className="muted">{block ? `${event.name} is only called to these courts.` : "Matches can be called to any open court."}</span>
        </span>
        {isDirector && !editingCourts && (
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              setCourts(block ?? []);
              setEditingCourts(true);
            }}
          >
            {block ? "Change courts" : "Set courts"}
          </button>
        )}
      </div>
      {isDirector && editingCourts && (
        <form
          className="schedule-court-form"
          onSubmit={(e) => {
            e.preventDefault();
            run({ courtIds: courts.length ? courts : null }, courts.length ? `${event.name} uses ${courtBlockLabel(state, courts)}` : `${event.name} can use any court`);
          }}
        >
          <CourtBlockPicker value={courts} onChange={setCourts} />
          <span className="row gap">
            <button type="submit" className="btn small primary">
              Save courts
            </button>
            <button type="button" className="btn small ghost" onClick={() => setEditingCourts(false)}>
              Cancel
            </button>
          </span>
        </form>
      )}
      {isDirector && editing && (
        <form
          className="row gap wrap"
          onSubmit={(e) => {
            e.preventDefault();
            const ms = venue.fromInput(when);
            run({ callFrom: ms }, ms ? `${event.name} starts ${venue.long(ms)}` : `${event.name} has no start time`);
          }}
        >
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label={`Courts open at (${venue.name})`} />
          <span className="muted small">{venue.name}</span>
          <button type="submit" className="btn small primary">
            Save
          </button>
          <button type="button" className="btn small ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
