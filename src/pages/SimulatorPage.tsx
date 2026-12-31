import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useVenueTime } from "../ui/venueTime";
import { courtBlockLabel } from "../engine/scheduler";
import { addPlannedEvents, applyScenario, DEFAULT_TIMING, simulate, type EventProjection, type PlannedEvent, type Scenario, type SimResult } from "../engine/simulate";
import type { Id, TournamentState } from "../engine/types";
import { Link } from "../nav";
import { api } from "../session";
import type { AdminDivision, RegistrationAdmin } from "../shared/api";
import { useStore } from "../store";
import { CourtBlockPicker, EmptyState } from "../ui/components";

// Schedule simulator: "what if" before committing to a plan. Plays the rest of
// the tournament forward with the real dispatcher (see engine/simulate.ts) and
// shows when each bracket should finish and how busy each court is. Changes are
// tried here first; "Apply" saves the ones the director wants.

type SortBy = "name" | "starts";
type PlanMode = "skip" | "registered" | "full";
type EventEdit = { callFrom?: number | null; courtIds?: Id[] | null };

const divisionEventId = (divisionId: string) => `div-${divisionId.slice(0, 8)}`;

/** Undrawn divisions as brackets: their registered teams, optionally filled to the team limit. */
function plannedFrom(divs: AdminDivision[], mode: PlanMode): PlannedEvent[] {
  if (mode === "skip") return [];
  return divs
    .filter((d) => d.status !== "drawn")
    .map((d) => {
      const names: Record<string, string> = {};
      const teams = d.entries
        .filter((e) => e.state === "active")
        .map((e, i) =>
          e.members.map((m, j) => {
            // Same account in two divisions = same player, so conflicts show up.
            const id = m.userId ? `user:${m.userId}` : `${d.id}-e${i}-${j}`;
            names[id] = m.name ?? "Open spot";
            return id;
          }),
        );
      if (mode === "full")
        for (let i = teams.length; i < d.maxTeams; i++) teams.push(Array.from({ length: d.teamSize }, (_, j) => `${d.id}-open${i}-${j}`));
      return {
        config: { id: divisionEventId(d.id), name: d.name, startsAt: d.startsAt, ...d.format, callFrom: d.callFrom },
        teams,
        names,
      };
    });
}

/** "Sat 9:00 AM", with the date when it's more than a few days off. */
const dayLabel = (venue: ReturnType<typeof useVenueTime>, ms: number) => (Math.abs(ms - Date.now()) > 5 * 86_400_000 ? venue.long(ms) : venue.label(ms));

/** "Courts 1–3", counting extra courts being tried out. */
const courtsUsed = (ids: Id[], state: TournamentState) =>
  courtBlockLabel({ ...state, courts: [...state.courts, ...ids.filter((id) => id.startsWith("sim-c")).map((id) => ({ id, name: `Court ${state.courts.length + Number(id.slice(5))}`, available: true }))] }, ids);

/** "1 h 5 min", "40 min" */
function duration(ms: number) {
  const mins = Math.round(Math.abs(ms) / 60_000);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ""}`;
}

function Delta({ before, after }: { before: number | null; after: number | null }) {
  if (before === null || after === null || Math.abs(after - before) < 60_000) return null;
  const sooner = after < before;
  return (
    <span className={`sim-delta ${sooner ? "ok" : "warn"}`}>
      {sooner ? "−" : "+"}
      {duration(after - before)}
    </span>
  );
}

export function SimulatorPage() {
  const { tid, state, now, can, perform, notify } = useStore();
  const venue = useVenueTime();
  const staff = can("brackets.create");

  // What-if settings
  const [minutesPerGame, setMinutesPerGame] = useState(DEFAULT_TIMING.minutesPerGame);
  const [changeover, setChangeover] = useState(DEFAULT_TIMING.changeoverMinutes);
  const savedRest = state.settings.restMinutes;
  const [rest, setRest] = useState(savedRest);
  // Follow the saved setting when it changes (after Apply, or another director's edit).
  useEffect(() => setRest(savedRest), [savedRest]);
  // Until the tournament has a setting, suggest what most events do: a few courts per bracket.
  const savedPer = state.settings.courtsPerBracket;
  const [perBracket, setPerBracket] = useState(savedPer ?? 3);
  useEffect(() => setPerBracket(savedPer ?? 3), [savedPer]);
  const [courtsOpen, setCourtsOpen] = useState<Record<Id, boolean>>({});
  const [extraCourts, setExtraCourts] = useState(0);
  const [edits, setEdits] = useState<Record<Id, EventEdit>>({});
  const [startInput, setStartInput] = useState("");
  const [divisions, setDivisions] = useState<AdminDivision[]>([]);
  const [plan, setPlan] = useState<PlanMode>("registered");
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState<{ by: SortBy; down: boolean }>({ by: "starts", down: false });

  const canDesk = can("registration.desk");
  const loadDivisions = useCallback(() => {
    if (!canDesk) return;
    api<{ ok: boolean } & Partial<RegistrationAdmin>>("GET", `/api/tournaments/${encodeURIComponent(tid)}/registration/admin`).then(
      ({ data }) => data.ok && setDivisions(data.divisions ?? []),
    );
  }, [tid, canDesk]);
  useEffect(loadDivisions, [loadDivisions]);
  const undrawn = useMemo(() => divisions.filter((d) => d.status !== "drawn"), [divisions]);

  // Undrawn divisions are planned as brackets; their start times can be tried too (saved to the division).
  const planned = useMemo(() => plannedFrom(undrawn, plan), [undrawn, plan]);
  const withPlanned = useMemo(() => addPlannedEvents(state, planned), [state, planned]);

  // Default start: now if play is under way; otherwise when the first bracket
  // opens, or 8 AM on the first day if no bracket has a start time yet.
  const defaultStart = useMemo(() => {
    if (Object.keys(withPlanned.assignments).length || Object.keys(withPlanned.results).length) return now;
    const opens = withPlanned.events.map((e) => e.callFrom).filter((t): t is number => !!t && t > now);
    if (opens.length) return Math.min(...opens);
    const firstDay = withPlanned.startDate ? (venue.fromInput(`${withPlanned.startDate}T08:00`) ?? 0) : 0;
    return firstDay > now ? firstDay : now;
  }, [withPlanned, now, venue]);
  const start = venue.fromInput(startInput) ?? defaultStart;

  // "Now" as it is vs. with the changes being tried, both with the same match timing.
  const current = useDeferredValue(useMemo(() => ({ state: withPlanned, start, timing: { minutesPerGame, changeoverMinutes: changeover } }), [withPlanned, start, minutesPerGame, changeover]));
  const baseline = useMemo(() => simulate(current.state, current.start, current.timing), [current]);
  // Big events take a moment to play out, so typing and tapping go first and the results follow.
  const tried = useDeferredValue(
    useMemo(() => {
      const scenario: Scenario = { courtsOpen, extraCourts, restMinutes: rest, courtsPerBracket: perBracket, events: edits };
      return { state: applyScenario(withPlanned, scenario), start, timing: { minutesPerGame, changeoverMinutes: changeover } };
    }, [withPlanned, start, minutesPerGame, changeover, rest, perBracket, courtsOpen, extraCourts, edits]),
  );
  const result = useMemo(() => simulate(tried.state, tried.start, tried.timing), [tried]);

  if (!staff) return <EmptyState>Only this tournament&apos;s staff can use the schedule simulator.</EmptyState>;
  if (!withPlanned.events.length)
    return (
      <EmptyState>
        <p>Nothing to simulate yet. Add a bracket, or a division on Registration.</p>
        <Link className="btn small ghost" to="/director/registration">
          Go to Registration
        </Link>
      </EmptyState>
    );

  const plannedIds = new Set(planned.map((p) => p.config.id));
  const divisionOf = (eventId: Id) => undrawn.find((d) => divisionEventId(d.id) === eventId);
  const changedCourts = state.courts.filter((c) => c.id in courtsOpen && courtsOpen[c.id] !== c.available);
  const changedEvents = Object.entries(edits).filter(([, e]) => e.callFrom !== undefined || e.courtIds !== undefined);
  const perChanged = perBracket !== (savedPer ?? 0);
  const dirty = perChanged || changedCourts.length > 0 || changedEvents.length > 0 || extraCourts > 0 || rest !== state.settings.restMinutes;

  const setEdit = (id: Id, e: EventEdit) => setEdits((cur) => ({ ...cur, [id]: { ...cur[id], ...e } }));
  const reset = () => {
    setCourtsOpen({});
    setExtraCourts(0);
    setEdits({});
    setRest(savedRest);
    setPerBracket(savedPer ?? 3);
  };
  /** After Apply: the saved state now holds the changes, so clear what was being tried (rest follows the saved value). */
  const clearTried = () => {
    setCourtsOpen({});
    setExtraCourts(0);
    setEdits({});
  };

  const apply = async () => {
    const lines = [
      ...changedCourts.map((c) => `${c.name}: ${courtsOpen[c.id] ? "open" : "closed"}`),
      ...(extraCourts ? [`Add ${extraCourts} court${extraCourts === 1 ? "" : "s"} (${state.courts.length + extraCourts} in all)`] : []),
      ...(perChanged ? [perBracket ? `Courts per bracket: up to ${perBracket}` : "Brackets use any open court"] : []),
      ...(rest !== state.settings.restMinutes ? [`Rest between matches: ${rest} min`] : []),
      ...changedEvents.map(([id]) => `${withPlanned.events.find((e) => e.id === id)?.name}: new start time or courts`),
    ];
    if (!confirm(`Apply these changes to the live tournament?\n\n${lines.join("\n")}`)) return;
    setBusy(true);
    const errors: string[] = [];
    const run = async (a: Parameters<typeof perform>[0]) => {
      const r = await perform(a);
      if (!r.ok) errors.push(r.error);
    };
    if (extraCourts) await run({ type: "updateTournament", input: { courts: state.courts.length + extraCourts } });
    for (const c of changedCourts) await run({ type: "setCourtAvailable", courtId: c.id, available: courtsOpen[c.id] });
    if (perChanged) await run({ type: "updateSettings", settings: { courtsPerBracket: perBracket } });
    if (rest !== state.settings.restMinutes) await run({ type: "updateSettings", settings: { restMinutes: rest } });
    for (const [id, e] of changedEvents) {
      const div = divisionOf(id);
      if (div) {
        if (e.callFrom !== undefined) {
          const { data } = await api<{ ok: boolean; error?: string }>("PATCH", `/api/tournaments/${encodeURIComponent(tid)}/registration/divisions/${div.id}`, { callFrom: e.callFrom });
          if (!data.ok) errors.push(data.error ?? "Couldn't save the division's start time.");
        }
        continue;
      }
      await run({ type: "setEventSchedule", eventId: id, ...(e.callFrom !== undefined ? { callFrom: e.callFrom } : {}), ...(e.courtIds !== undefined ? { courtIds: e.courtIds } : {}) });
    }
    setBusy(false);
    if (errors.length) notify(errors[0]);
    else {
      notify("Changes applied");
      clearTried();
      loadDivisions(); // re-plan with the divisions' saved start times
    }
  };

  const stuck = result.events.filter((e) => e.stuck);
  const byName = (a: EventProjection, b: EventProjection) => a.name.localeCompare(b.name, "en", { numeric: true });
  // Brackets with nothing left to call come first; ones that can't start come last.
  const startOf = (e: EventProjection) => e.firstStart ?? (e.stuck ? Number.MAX_SAFE_INTEGER : 0);
  const inOrder = [...result.events].sort((a, b) => (sort.by === "name" ? byName(a, b) : startOf(a) - startOf(b) || byName(a, b)) * (sort.down ? -1 : 1));
  const sortHead = (by: SortBy, label: string) => (
    <th aria-sort={sort.by !== by ? undefined : sort.down ? "descending" : "ascending"}>
      <button type="button" className="sort-btn" onClick={() => setSort({ by, down: sort.by === by && !sort.down })}>
        {label}
        <svg className={sort.by === by ? "on" : ""} width="10" height="14" viewBox="0 0 10 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {(sort.by !== by || !sort.down) && <path d="M2 5l3-3 3 3" />}
          {(sort.by !== by || sort.down) && <path d="M2 9l3 3 3-3" />}
        </svg>
      </button>
    </th>
  );
  const live = Object.keys(state.assignments).length > 0;

  return (
    <section className="sim">
      <div className="page-head">
        <h1>Schedule simulator</h1>
      </div>
      <p className="muted">
        See how the day should run. Each bracket plays on its own courts until it finishes. As teams are knocked out, its courts pass to the next bracket. Try changes
        below: nothing is saved until you apply it. Times are guesses, since real matches run long or short.
      </p>

      <div className="stats">
        <div className="card stat">
          <span className="muted small">Last match ends</span>
          <strong>{result.end ? dayLabel(venue, result.end) : "Nothing left to play"}</strong>
          <Delta before={baseline.end} after={result.end} />
        </div>
        <div className="card stat">
          <span className="muted small">{live ? "Play left" : "Length of play"}</span>
          <strong>{result.end ? duration(result.playMinutes * 60_000) : "—"}</strong>
        </div>
        <div className="card stat">
          <span className="muted small">Most brackets at once</span>
          <strong>{result.mostBrackets}</strong>
        </div>
        <div className="card stat">
          <span className="muted small">Open courts in use</span>
          <strong>{Math.round(result.utilization * 100)}%</strong>
          {result.utilization < 0.6 && result.end && <span className="muted small">{perBracket > 1 ? "Courts sit idle a lot: try fewer courts per bracket" : "Courts sit idle a lot: fewer courts may do"}</span>}
        </div>
        {stuck.length > 0 && (
          <div className="card stat">
            <span className="muted small">Can&apos;t finish</span>
            <strong className="warn">
              {stuck.length} {stuck.length === 1 ? "bracket" : "brackets"}
            </strong>
          </div>
        )}
      </div>

      <div className="card form sim-knobs">
        <h2>Try changes</h2>
        <div className="row wrap">
          <label>
            Play starts ({venue.name})
            <input type="datetime-local" value={startInput || venue.toInput(defaultStart)} onChange={(e) => setStartInput(e.target.value)} />
            <span className="muted small">
              {startInput ? (
                <button type="button" className="btn small ghost" onClick={() => setStartInput("")}>
                  Back to {defaultStart === now ? "now" : "the first start time"}
                </button>
              ) : defaultStart === now ? (
                "Now"
              ) : (
                "First start time (brackets with a later time wait for it)"
              )}
            </span>
          </label>
          <label>
            Minutes per game
            <input type="number" min={5} max={40} value={minutesPerGame} onChange={(e) => setMinutesPerGame(Math.max(5, Math.min(40, Number(e.target.value) || 12)))} />
            <span className="muted small">A game to 11. Best of 3 ≈ 2.5 games</span>
          </label>
          <label>
            Changeover (min)
            <input type="number" min={0} max={20} value={changeover} onChange={(e) => setChangeover(Math.max(0, Math.min(20, Number(e.target.value) || 0)))} />
            <span className="muted small">Between matches on a court</span>
          </label>
          <label>
            Player rest (min)
            <input type="number" min={0} max={120} value={rest} onChange={(e) => setRest(Math.max(0, Math.min(120, Number(e.target.value) || 0)))} />
            <span className="muted small">Between a player&apos;s matches</span>
          </label>
        </div>
        <div className="sim-courts">
          <span className="small">Courts per bracket</span>
          <div className="segmented" role="group" aria-label="Courts per bracket">
            {[...new Set([1, 2, 3, 4, perBracket, 0])].map((n) => (
              <button key={n} type="button" className={perBracket === n ? "on" : ""} aria-pressed={perBracket === n} onClick={() => setPerBracket(n)}>
                {n ? `Up to ${n}` : "Any court"}
              </button>
            ))}
          </div>
          <span className="muted small">
            {perBracket ? "Brackets start in order of start time. The rest wait for a court." : "Every bracket is spread across all open courts."}
          </span>
        </div>
        <div className="sim-courts">
          <span className="small">Courts</span>
          <div className="court-picker">
            {state.courts.map((c) => {
              const open = courtsOpen[c.id] ?? c.available;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`court-chip ${open ? "on" : ""}`}
                  aria-pressed={open}
                  title={open ? "Open: tap to try without it" : "Closed: tap to try with it"}
                  onClick={() => setCourtsOpen((cur) => ({ ...cur, [c.id]: !open }))}
                >
                  {c.name.replace(/^Court\s+/i, "")}
                </button>
              );
            })}
            <span className="sim-extra">
              <button type="button" className="btn small ghost" onClick={() => setExtraCourts((n) => Math.max(0, n - 1))} disabled={!extraCourts} aria-label="One fewer extra court">
                −
              </button>
              <span className="small">{extraCourts ? `+${extraCourts} extra` : "Extra courts"}</span>
              <button type="button" className="btn small ghost" onClick={() => setExtraCourts((n) => Math.min(20, n + 1))} aria-label="One more extra court">
                +
              </button>
            </span>
          </div>
        </div>
        {undrawn.length > 0 && (
          <div className="sim-courts">
            <span className="small">Divisions not drawn yet ({undrawn.length})</span>
            <div className="segmented" role="group" aria-label="Plan undrawn divisions">
              {(
                [
                  ["skip", "Leave out"],
                  ["registered", "As registered"],
                  ["full", "If they fill up"],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" className={plan === k ? "on" : ""} aria-pressed={plan === k} onClick={() => setPlan(k)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="row">
          <button type="button" className="btn primary" disabled={!dirty || busy} onClick={apply}>
            {busy ? "Applying…" : "Apply changes"}
          </button>
          <button type="button" className="btn ghost" disabled={!dirty || busy} onClick={reset}>
            Reset
          </button>
          {!dirty && <span className="muted small sim-hint">Change something above to compare it with the current plan.</span>}
        </div>
      </div>

      <h2 className="section-title">Brackets</h2>
      <div className="card sim-table-wrap" tabIndex={0} role="region" aria-label="Brackets table (scrolls sideways)">
        <table className="reg-table sim-table">
          <thead>
            <tr>
              {sortHead("name", "Bracket")}
              <th>Should finish</th>
              <th>Courts</th>
              {sortHead("starts", "Starts")}
              <th>Matches</th>
            </tr>
          </thead>
          <tbody>
            {inOrder.map((p) => (
              <EventRow
                key={p.eventId}
                p={p}
                base={baseline.events.find((b) => b.eventId === p.eventId)}
                state={withPlanned}
                planned={plannedIds.has(p.eventId)}
                edit={edits[p.eventId]}
                setEdit={(e) => setEdit(p.eventId, e)}
              />
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="section-title">Court use</h2>
      <Timeline result={result} state={withPlanned} />
    </section>
  );
}

/** Minutes a match can be ready with no court before the director hears about it. */
const LONG_WAIT = 20;

function EventRow({
  p,
  base,
  state,
  planned,
  edit,
  setEdit,
}: {
  p: SimResult["events"][number];
  base?: SimResult["events"][number];
  state: TournamentState;
  planned: boolean;
  edit?: EventEdit;
  setEdit: (e: EventEdit) => void;
}) {
  const e = state.events.find((x) => x.id === p.eventId)!;
  const venue = useVenueTime();
  const [picking, setPicking] = useState(false);
  const callFrom = edit?.callFrom !== undefined ? edit.callFrom : (e.callFrom ?? null);
  const courtIds = edit?.courtIds !== undefined ? edit.courtIds : (e.courtIds ?? null);
  const done = p.matches > 0 && p.played === p.matches;
  return (
    <tr>
      <td>
        <strong>{p.name}</strong>
        {planned && <span className="pill pill-awaiting_confirm sim-tag">not drawn</span>}
      </td>
      <td>
        {done ? (
          <span className="ok">Finished</span>
        ) : p.stuck ? (
          <span className="warn small">Can&apos;t finish: {p.stuck}</span>
        ) : p.finish ? (
          <>
            <strong>{dayLabel(venue, p.finish)}</strong> <Delta before={base?.finish ?? null} after={p.finish} />
          </>
        ) : (
          <span className="muted">—</span>
        )}
      </td>
      <td>
        {planned ? (
          p.courtIds.length ? courtsUsed(p.courtIds, state) : <span className="muted small">Any court</span>
        ) : (
          <>
            <button type="button" className="btn small ghost" onClick={() => setPicking((v) => !v)} disabled={done}>
              {courtIds ? courtBlockLabel(state, courtIds) : "Choose courts"}
            </button>
            {!courtIds && p.courtIds.length > 0 && <div className="muted small sim-plays">Plays on {courtsUsed(p.courtIds, state)}</div>}
            {picking && <CourtBlockPicker value={courtIds ?? []} onChange={(ids) => setEdit({ courtIds: ids.length ? ids : null })} />}
          </>
        )}
      </td>
      <td>
        {done ? (
          <span className="muted">—</span>
        ) : (
          <>
            <input
              type="datetime-local"
              className="sim-time"
              value={venue.toInput(callFrom)}
              onChange={(ev) => setEdit({ callFrom: venue.fromInput(ev.target.value) })}
              aria-label={`${p.name} courts open at`}
            />
            <div className="muted small">{p.firstStart ? `First match ${dayLabel(venue, p.firstStart)}` : "No start time"}</div>
          </>
        )}
      </td>
      <td>
        {p.played}/{p.matches} played
        {p.longestWaitMinutes >= LONG_WAIT && (
          <div className="muted small">
            Longest wait for a court: <strong>{duration(p.longestWaitMinutes * 60_000)}</strong>
          </div>
        )}
      </td>
    </tr>
  );
}

const HUES = [222, 160, 28, 280, 350, 190, 95, 45, 310, 130];

function Timeline({ result, state }: { result: SimResult; state: TournamentState }) {
  const venue = useVenueTime();
  const [picked, setPicked] = useState<Id | null>(null);
  if (!result.end) return <EmptyState>No matches left to put on courts.</EmptyState>;
  const hue = new Map(state.events.map((e, i) => [e.id, HUES[i % HUES.length]]));
  const slots = result.courts.flatMap((c) => c.slots);
  const shown = slots.some((x) => x.eventId === picked) ? picked : null;
  const dayOf = (t: number) => venue.toInput(Math.max(t, result.start)).slice(0, 10);
  const days = [...new Set(slots.map((x) => dayOf(x.start)))].sort();
  return (
    <div className="card sim-timeline" role="group" aria-label="Court use" tabIndex={0}>
      <div className="sim-legend small">
        {result.events
          .filter((e) => slots.some((x) => x.eventId === e.eventId))
          .map((e) => (
            <button key={e.eventId} type="button" className="sim-key" aria-pressed={shown === e.eventId} onClick={() => setPicked(shown === e.eventId ? null : e.eventId)}>
              <i style={{ background: `hsl(${hue.get(e.eventId)} 65% 55%)` }} /> {e.name}
            </button>
          ))}
      </div>
      <p className="muted small sim-key-tip">Tap a bracket to see only its matches.</p>
      {days.map((day) => (
        <DayTimeline key={day} result={result} on={(t) => dayOf(t) === day} titled={days.length > 1} hue={hue} shown={shown} />
      ))}
      {result.courts.some((c) => c.hypothetical) && <p className="muted small">* Extra court you&apos;re trying out.</p>}
    </div>
  );
}

/** One day of play, from its first match to its last. */
function DayTimeline({ result, on, titled, hue, shown }: { result: SimResult; on: (t: number) => boolean; titled: boolean; hue: Map<Id, number>; shown: Id | null }) {
  const venue = useVenueTime();
  const courts = result.courts.map((c) => ({ ...c, slots: c.slots.filter((x) => on(x.start)) }));
  const slots = courts.flatMap((c) => c.slots);
  const from = Math.max(result.start, Math.min(...slots.map((x) => x.start)));
  const span = Math.max(...slots.map((x) => x.end)) - from;
  const pct = (t: number) => `${(Math.max(0, t - from) / span) * 100}%`;
  const HOUR = 3_600_000;
  const step = Math.max(1, Math.ceil(span / HOUR / 8)) * HOUR; // at most 8 labels, so they never touch
  const ticks: number[] = [];
  for (let t = Math.ceil(from / HOUR) * HOUR; t < from + span; t += step) ticks.push(t);
  return (
    <>
      {titled && <h3 className="sim-day">{new Date(from).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: venue.zone })}</h3>}
      <div className="sim-axis">
        {ticks.map((t) => (
          <span key={t} style={{ left: pct(t) }}>
            {new Date(t).toLocaleTimeString("en-US", { hour: "numeric", timeZone: venue.zone })}
          </span>
        ))}
      </div>
      {courts.map((c) => (
        <div key={c.courtId} className={`sim-court ${c.open ? "" : "closed"}`}>
          <span className="sim-court-name small" title={c.hypothetical ? "Extra court (what-if)" : undefined}>
            {c.name}
            {c.hypothetical && " *"}
          </span>
          <div className="sim-lane">
            {!c.open && <span className="muted small sim-closed">Closed</span>}
            {c.slots.map((x) => (
              <div
                key={x.matchId}
                className={`sim-slot ${x.live ? "live" : ""} ${shown && shown !== x.eventId ? "dim" : ""}`}
                style={{ left: pct(x.start), width: `calc(${(((x.end - Math.max(x.start, from)) / span) * 100).toFixed(3)}% - 1px)`, background: `hsl(${hue.get(x.eventId)} 65% 55%)` }}
                title={`${x.label}\n${venue.label(x.start)} – ${venue.time(x.end)}${x.live ? " (on court now)" : ""}`}
              />
            ))}
          </div>
          <span className="sim-court-use small muted">{c.open ? `${Math.round((c.slots.reduce((n, x) => n + x.end - Math.max(x.start, from), 0) / span) * 100)}%` : ""}</span>
        </div>
      ))}
    </>
  );
}
