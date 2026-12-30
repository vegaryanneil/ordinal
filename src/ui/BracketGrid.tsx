import { useMemo, useState, type ReactNode } from "react";
import type { AdminDivision } from "../shared/api";
import { STANDARD_AGES, STANDARD_BRACKETS, STANDARD_EVENTS, STANDARD_LEVELS, standardByName, type StandardBracket } from "../shared/standardBrackets";

// The director's overview of a tournament's divisions: every standard bracket in a
// grid (event × skill level, one grid per age group), plus any custom divisions.
// Check brackets to remove several at once, or a rating or event to check its whole
// column or row; add removed ones back with a click.

type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type Call = <T>(method: string, path: string, body?: unknown) => Promise<Res<T>>;

const teamsIn = (d: AdminDivision) => d.entries.filter((e) => e.state !== "withdrawn").length;
/** Why a division can't be removed from here, or null if it can. */
const lockedBecause = (d: AdminDivision): string | null => {
  if (d.status === "drawn") return "Drawn";
  const n = teamsIn(d);
  return n ? `${n} ${n === 1 ? "team" : "teams"}` : null;
};

/** A checkbox for a whole column, row or age group: checked when all of it is, a dash when only some is. */
export function GroupCheck({ on, some, disabled, label, title, onChange, children }: { on: boolean; some: boolean; disabled: boolean; label: string; title?: string; onChange: () => void; children: ReactNode }) {
  return (
    <label className={`bg-group ${disabled ? "disabled" : ""}`} title={title}>
      <input
        type="checkbox"
        checked={on}
        disabled={disabled}
        ref={(el) => {
          if (el) el.indeterminate = some && !on;
        }}
        onChange={onChange}
        aria-label={label}
      />
      {children}
    </label>
  );
}

export function BracketGrid({ divisions, base, call, notify }: { divisions: AdminDivision[]; base: string; call: Call; notify: (s: string) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const byKey = useMemo(() => {
    const m = new Map<string, AdminDivision>();
    for (const d of divisions) {
      const b = standardByName(d.name);
      if (b && !m.has(b.key)) m.set(b.key, d);
    }
    return m;
  }, [divisions]);
  const custom = divisions.filter((d) => !standardByName(d.name) || byKey.get(standardByName(d.name)!.key)?.id !== d.id);
  const missing = STANDARD_BRACKETS.filter((b) => !byKey.has(b.key));
  const removable = (d: AdminDivision | undefined): d is AdminDivision => !!d && !lockedBecause(d);

  const toggle = (ids: string[], on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  /** Checks every removable division in a group, or unchecks them if they're all checked already. */
  const toggleGroup = (ds: (AdminDivision | undefined)[]) => {
    const ids = ds.filter(removable).map((d) => d.id);
    toggle(ids, !ids.every((id) => picked.has(id)));
  };

  const groupCheck = (ds: (AdminDivision | undefined)[], label: string, children: ReactNode) => {
    const open = ds.filter(removable);
    const n = open.filter((d) => picked.has(d.id)).length;
    const title = open.length ? undefined : ds.some(Boolean) ? "Every bracket here has teams or is drawn, so none can be removed" : "No brackets here yet";
    return (
      <GroupCheck on={n > 0 && n === open.length} some={n > 0} disabled={busy || !open.length} label={title ? `${label}. ${title}` : label} title={title} onChange={() => toggleGroup(ds)}>
        {children}
      </GroupCheck>
    );
  };

  const remove = async () => {
    const ids = [...picked];
    if (!window.confirm(`Remove ${ids.length} ${ids.length === 1 ? "bracket" : "brackets"}? You can add standard brackets back later.`)) return;
    setBusy(true);
    const out = await call<{ removed: number; kept: { name: string; reason: string }[] }>("POST", `${base}/divisions/remove`, { ids });
    setBusy(false);
    if (!out.ok) return;
    setPicked(new Set());
    notify(
      `Removed ${out.removed} ${out.removed === 1 ? "bracket" : "brackets"}` +
        (out.kept.length ? `. Kept ${out.kept.map((k) => `${k.name} (${k.reason})`).join(", ")}.` : ""),
    );
  };
  const addBack = async (keys?: string[]) => {
    setBusy(true);
    const out = await call<{ added: number }>("POST", `${base}/divisions/standard`, keys ? { keys } : {});
    setBusy(false);
    if (out.ok) notify(`Added ${out.added} ${out.added === 1 ? "bracket" : "brackets"}`);
  };

  const cell = (b: StandardBracket) => {
    const d = byKey.get(b.key);
    if (!d)
      return (
        <td key={b.key} className="bg-cell bg-missing">
          <button type="button" className="btn small ghost" disabled={busy} onClick={() => addBack([b.key])} aria-label={`Add ${b.name} back`}>
            + Add
          </button>
        </td>
      );
    const locked = lockedBecause(d);
    return (
      <td key={b.key} className={`bg-cell ${picked.has(d.id) ? "bg-picked" : ""}`}>
        <label className="bg-check" title={locked ? `${d.name}: ${locked}, so it can't be removed from here` : undefined}>
          <input type="checkbox" disabled={!!locked || busy} checked={picked.has(d.id)} onChange={(e) => toggle([d.id], e.target.checked)} aria-label={d.name} />
          {locked && <span className="bg-note">{locked}</span>}
        </label>
      </td>
    );
  };

  return (
    <div className="card bracket-grid">
      <div className="bracket-grid-head">
        <div>
          <h3>Brackets</h3>
          <p className="muted small">
            New tournaments start with every standard bracket. Check the ones you won&apos;t run, then remove them. Check a rating or an event to pick its whole column
            or row. Brackets with teams signed up are locked until those teams withdraw.
          </p>
        </div>
      </div>

      {STANDARD_AGES.map((age) => {
        const rows = STANDARD_EVENTS.map((ev) => ({ ev, brackets: STANDARD_LEVELS.map((l) => STANDARD_BRACKETS.find((b) => b.key === `${ev.id}-${l}-${age.id}`)!) }));
        const all = rows.flatMap((r) => r.brackets.map((b) => byKey.get(b.key)));
        return (
          <div key={age.id} className="bracket-grid-table">
            <div className="row gap bracket-grid-caption">
              <h4>{age.label}</h4>
              {groupCheck(all, `Every ${age.label} bracket`, "Check all")}
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Event</th>
                    {STANDARD_LEVELS.map((l) => {
                      const col = rows.map((r) => byKey.get(`${r.ev.id}-${l}-${age.id}`));
                      return (
                        <th key={l} scope="col">
                          {groupCheck(col, `Every ${l} bracket, ${age.label}`, l)}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ ev, brackets }) => (
                    <tr key={ev.id}>
                      <th scope="row">
                        {groupCheck(
                          brackets.map((b) => byKey.get(b.key)),
                          `Every ${ev.name} bracket, ${age.label}`,
                          ev.name,
                        )}
                      </th>
                      {brackets.map(cell)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      {custom.length > 0 && (
        <fieldset className="plain-fieldset bracket-grid-custom">
          <legend>Your own divisions</legend>
          {custom.map((d) => {
            const locked = lockedBecause(d);
            return (
              <label key={d.id} className="check-row">
                <input type="checkbox" disabled={!!locked || busy} checked={picked.has(d.id)} onChange={(e) => toggle([d.id], e.target.checked)} /> {d.name}
                {locked && <span className="muted small"> · {locked}</span>}
              </label>
            );
          })}
        </fieldset>
      )}

      <div className="row gap bracket-grid-actions">
        <button type="button" className="btn danger" disabled={busy || picked.size === 0} onClick={remove}>
          Remove {picked.size || ""} {picked.size === 1 ? "bracket" : "brackets"}
        </button>
        {picked.size > 0 && (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setPicked(new Set())}>
            Uncheck all
          </button>
        )}
        {missing.length > 0 && (
          <button type="button" className="btn" disabled={busy} onClick={() => addBack()}>
            Add the {missing.length} missing {missing.length === 1 ? "bracket" : "brackets"}
          </button>
        )}
      </div>
    </div>
  );
}
