import { useEffect, useState } from "react";
import { Link } from "../nav";
import { api } from "../session";
import { eventGroupOf, STANDARD_EVENTS } from "../shared/standardBrackets";
import { useStore } from "../store";
import { GroupCheck } from "../ui/BracketGrid";
import { EmptyState } from "../ui/components";
import { useAdminDivisions } from "../ui/useAdminDivisions";
import { useVenueTime } from "../ui/venueTime";

// Every bracket's start time in one list: drawn brackets, and divisions still
// taking sign-ups (the time carries over when they're drawn).

function StartRow({ item, picked, busy, onPick, onSave }: { item: Item; picked: boolean; busy: boolean; onPick: () => void; onSave: (ms: number | null) => void }) {
  const { name, detail, to, value, disabled } = item;
  const venue = useVenueTime();
  const saved = venue.toInput(value);
  const [when, setWhen] = useState(saved);
  useEffect(() => setWhen(saved), [saved]);
  const save = (next: string) => onSave(venue.fromInput(next));
  return (
    <li className={`card start-row ${picked ? "picked" : ""}`}>
      {!disabled && <input type="checkbox" checked={picked} disabled={busy} onChange={onPick} aria-label={`Check ${name}`} />}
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

interface Item {
  key: string;
  id: string;
  drawn: boolean;
  name: string;
  detail: string;
  to?: string;
  value: number | null;
  teams: number;
  disabled: boolean;
}

/** "3.5" from "Men's Doubles 3.5 50+"; null when a name has no rating. */
const levelOf = (name: string) => name.match(/\b\d\.\d\+?/)?.[0] ?? null;
const brackets = (n: number) => `${n} ${n === 1 ? "bracket" : "brackets"}`;

export function StartTimesPage() {
  const { state, notify, can } = useStore();
  const venue = useVenueTime();
  const { divisions, reload, base } = useAdminDivisions();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [when, setWhen] = useState(state.startDate ? `${state.startDate}T08:00` : "");
  const [busy, setBusy] = useState(false);
  // Null until they choose: with dozens of empty divisions, start with the ones that have teams.
  const [showAll, setShowAll] = useState<boolean | null>(null);

  if (!can("brackets.create")) return <EmptyState>Only this tournament&apos;s staff can set start times.</EmptyState>;

  const setup = can("registration.setup");
  const items: Item[] = [
    ...state.events.map((e) => ({ key: `e:${e.id}`, id: e.id, drawn: true, name: e.name, detail: `Drawn · ${e.formatLabel}`, to: `/events/${encodeURIComponent(e.id)}`, value: e.callFrom ?? null, teams: 1, disabled: false })),
    ...(divisions ?? [])
      .filter((d) => d.status !== "drawn")
      .map((d) => {
        const teams = d.entries.filter((e) => e.state !== "withdrawn").length;
        return { key: `d:${d.id}`, id: d.id, drawn: false, name: d.name, detail: `${teams ? `${teams} ${teams === 1 ? "team" : "teams"}` : "No sign-ups yet"} · ${d.formatLabel}`, value: d.callFrom, teams, disabled: !setup };
      }),
  ];
  const withTeams = items.filter((i) => i.teams > 0);
  const canFilter = withTeams.length > 0 && withTeams.length < items.length;
  const all = !canFilter || (showAll ?? items.length <= 12);
  const shown = all ? items : withTeams;
  const open = shown.filter((i) => !i.disabled);
  const chosen = open.filter((i) => picked.has(i.key));
  const unset = shown.filter((i) => !i.value);
  const groups = [...STANDARD_EVENTS.map((e) => ({ id: e.id as string, name: e.name })), { id: "", name: "Other brackets" }]
    .map((g) => ({ ...g, items: shown.filter((i) => (eventGroupOf(i.name)?.id ?? "") === g.id) }))
    .filter((g) => g.items.length);
  const levels = [...new Set(open.flatMap((i) => levelOf(i.name) ?? []))].sort((a, b) => a.localeCompare(b));

  const save = async (list: Item[], ms: number | null) => {
    setBusy(true);
    try {
      const { data } = await api<{ ok: boolean; error?: string }>("POST", `${base}/start-times`, {
        eventIds: list.filter((i) => i.drawn).map((i) => i.id),
        divisionIds: list.filter((i) => !i.drawn).map((i) => i.id),
        callFrom: ms,
      });
      const who = list.length === 1 ? list[0].name : brackets(list.length);
      notify(data.ok ? (ms ? `${who} ${list.length === 1 ? "starts" : "start"} ${venue.label(ms)}` : `Cleared the start time for ${who}`) : (data.error ?? "Couldn't save that. Try again."));
      if (data.ok) {
        await reload();
        if (list.length > 1) setPicked(new Set());
      }
    } catch {
      notify("Couldn't save that. Check your connection and try again.");
    }
    setBusy(false);
  };
  /** A checkbox for several brackets at once: checks them all, or unchecks them if they all are. */
  const pickMany = (list: Item[], label: string, text: string) => {
    const can = list.filter((i) => !i.disabled);
    const n = can.filter((i) => picked.has(i.key)).length;
    return (
      <GroupCheck
        key={text}
        on={n > 0 && n === can.length}
        some={n > 0}
        disabled={busy || !can.length}
        label={label}
        onChange={() =>
          setPicked((p) => {
            const next = new Set(p);
            for (const i of can) n === can.length ? next.delete(i.key) : next.add(i.key);
            return next;
          })
        }
      >
        {text}
      </GroupCheck>
    );
  };

  return (
    <section>
      <div className="page-head">
        <h1>Start times</h1>
      </div>
      <p className="muted">Check the brackets that start together, then set their date and time once. Matches aren&apos;t called before the start time, and players can check in that day.</p>
      <p>
        <strong>Times are in {venue.name}</strong>, where the tournament is played.{" "}
        {can("tournament.edit") && (
          <Link to="/director/settings" className="btn small ghost">
            Change time zone
          </Link>
        )}
      </p>
      {!setup && items.some((i) => i.disabled) && <p className="muted small">Only the Tournament Director can set times for divisions that aren&apos;t drawn yet.</p>}
      {unset.length > 0 && (
        <p className="note warn" role="status">
          {unset.length === 1 ? "1 bracket has" : `${unset.length} brackets have`} no start time. Once drawn, matches can be called right away, and players can check in on any day of the tournament.
        </p>
      )}

      {items.length > 0 && (
        <div className="card pick-tools">
          {canFilter && (
            <label className="toggle">
              <input type="checkbox" checked={!all} onChange={(e) => (setShowAll(!e.target.checked), setPicked(new Set()))} /> Only show brackets with teams
            </label>
          )}
          {open.length > 1 && (
            <div className="pick-quick" role="group" aria-label="Check several brackets">
              {pickMany(open, "Every bracket shown", "All")}
              {unset.some((i) => !i.disabled) && unset.length < shown.length && pickMany(unset, "Every bracket with no time", "No time yet")}
              {levels.length > 1 && levels.map((l) => pickMany(open.filter((i) => levelOf(i.name) === l), `Every ${l} bracket`, l))}
            </div>
          )}
        </div>
      )}

      {groups.map((g) => (
        <div key={g.id} className="pick-group">
          <h2 className="section-title">{g.items.some((i) => !i.disabled) ? pickMany(g.items, `Every ${g.name} bracket`, g.name) : g.name}</h2>
          <ul className="event-list">
            {g.items.map((i) => (
              <StartRow
                key={i.key}
                item={i}
                picked={picked.has(i.key)}
                busy={busy}
                onPick={() =>
                  setPicked((p) => {
                    const next = new Set(p);
                    if (!next.delete(i.key)) next.add(i.key);
                    return next;
                  })
                }
                onSave={(ms) => save([i], ms)}
              />
            ))}
          </ul>
        </div>
      ))}

      {chosen.length > 0 && (
        <form
          className="pick-bar"
          aria-label="Set a time for the checked brackets"
          onSubmit={(e) => {
            e.preventDefault();
            save(chosen, venue.fromInput(when));
          }}
        >
          <strong>{chosen.length} checked</strong>
          <input type="datetime-local" required value={when} disabled={busy} onChange={(e) => setWhen(e.target.value)} aria-label={`Start time for ${brackets(chosen.length)}`} />
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : `Set ${brackets(chosen.length)}`}
          </button>
          {chosen.some((i) => i.value) && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => window.confirm(`Clear the start time for ${brackets(chosen.length)}?`) && save(chosen, null)}>
              Clear times
            </button>
          )}
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setPicked(new Set())}>
            Uncheck all
          </button>
        </form>
      )}
      {divisions && !items.length && <EmptyState>No brackets yet. Add one, or set up registration, then come back to set the times.</EmptyState>}
    </section>
  );
}
