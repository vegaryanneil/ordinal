import { useState } from "react";

// Changes a round's match-ups by hand. Used for players (two a side, or one in
// singles), fixed pairs, and whole teams. Picking someone who's already in the
// round swaps the two, so nobody is ever in it twice.

export interface Matchup {
  /** Which game of the round this was; null for a new one. */
  from: number | null;
  court: number;
  /** Option keys, "" for an open spot. */
  a: string[];
  b: string[];
  /** Has a score, so its players are settled. */
  locked: boolean;
}

export interface MatchupOption {
  key: string;
  label: string;
  /** Checked in tonight. */
  here: boolean;
}

export function MatchupEditor({
  title,
  hint,
  initial,
  options,
  perSide,
  courts,
  noun,
  onSave,
  onCancel,
  onRemove,
}: {
  title: string;
  hint?: string;
  initial: Matchup[];
  options: MatchupOption[];
  perSide: number;
  courts: number;
  noun: "player" | "team";
  onSave: (rows: Matchup[]) => Promise<void>;
  onCancel: () => void;
  /** Takes the whole round off the night. Left out when it can't be removed. */
  onRemove?: () => void;
}) {
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState(false);
  const label = (key: string) => options.find((o) => o.key === key)?.label ?? "Player";
  const rowOf = (key: string) => rows.find((r) => r.a.includes(key) || r.b.includes(key));
  const sitting = options.filter((o) => o.here && !rowOf(o.key));
  const open = rows.some((r) => [...r.a, ...r.b].some((k) => !k));

  const pick = (at: number, side: "a" | "b", spot: number, key: string) => {
    const was = rows[at][side][spot];
    setRows(
      rows.map((r, i) => {
        const put = (s: "a" | "b") => r[s].map((k, j) => (i === at && s === side && j === spot ? key : key && k === key ? was : k));
        return { ...r, a: put("a"), b: put("b") };
      }),
    );
  };
  const move = (at: number, court: number) => setRows(rows.map((r, i) => (i === at ? { ...r, court } : r.court === court ? { ...r, court: rows[at].court } : r)));
  const free = Array.from({ length: courts }, (_, i) => i + 1).find((c) => !rows.some((r) => r.court === c));

  const select = (r: Matchup, at: number, side: "a" | "b", spot: number) => {
    const option = (o: MatchupOption) => {
      const on = rowOf(o.key);
      return (
        <option key={o.key} value={o.key} disabled={!!on?.locked}>
          {o.label}
          {on === r ? "" : on ? ` (Court ${on.court})` : o.here ? " (sitting out)" : ""}
        </option>
      );
    };
    const away = options.filter((o) => !o.here);
    return (
      <select key={spot} aria-label={`Court ${r.court}, side ${side === "a" ? 1 : 2}${perSide > 1 ? `, player ${spot + 1}` : ""}`} value={r[side][spot]} onChange={(e) => pick(at, side, spot, e.target.value)}>
        <option value="">Pick a {noun}</option>
        <optgroup label="Checked in">{options.filter((o) => o.here).map(option)}</optgroup>
        {away.length > 0 && <optgroup label="Not checked in (picking checks them in)">{away.map(option)}</optgroup>}
      </select>
    );
  };

  return (
    <form
      className="matchup-editor"
      aria-label={title}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onSave(rows);
        setBusy(false);
      }}
    >
      <p className="muted small">{hint ?? `Pick a ${noun} who's already playing and the two swap places.`}</p>
      {rows.map((r, at) => (
        <fieldset key={at} className="matchup">
          <legend className="visually-hidden">Court {r.court}</legend>
          <div className="matchup-head">
            <label className="small">
              Court
              <select value={r.court} onChange={(e) => move(at, Number(e.target.value))}>
                {Array.from({ length: Math.max(courts, r.court) }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
            {r.locked ? (
              <span className="muted small">Has a score, so the {noun}s can&apos;t change.</span>
            ) : (
              rows.length > 1 && (
                <button type="button" className="btn small ghost" aria-label={`Remove the ${noun === "team" && perSide === 1 ? "match" : "game"} on Court ${r.court}`} onClick={() => setRows(rows.filter((_, i) => i !== at))}>
                  Remove
                </button>
              )
            )}
          </div>
          <div className="matchup-sides">
            {r.locked ? <strong>{r.a.map(label).join(" & ")}</strong> : <div className="matchup-side">{r.a.map((_, spot) => select(r, at, "a", spot))}</div>}
            <span className="muted matchup-vs">vs</span>
            {r.locked ? <strong>{r.b.map(label).join(" & ")}</strong> : <div className="matchup-side">{r.b.map((_, spot) => select(r, at, "b", spot))}</div>}
          </div>
        </fieldset>
      ))}
      <p className="muted small" aria-live="polite">
        {sitting.length ? `Sitting out: ${sitting.map((o) => o.label).join(", ")}` : `Every checked-in ${noun} is playing.`}
      </p>
      <div className="row wrap">
        <button type="submit" className="btn small primary" disabled={busy || open}>
          Save match-ups
        </button>
        {free !== undefined && options.length >= (rows.length + 1) * perSide * 2 && (
          <button type="button" className="btn small ghost" onClick={() => setRows([...rows, { from: null, court: free, a: Array(perSide).fill(""), b: Array(perSide).fill(""), locked: false }])}>
            Add a game
          </button>
        )}
        <button type="button" className="btn small ghost" onClick={onCancel}>
          Cancel
        </button>
        {onRemove && (
          <button type="button" className="btn small ghost" onClick={onRemove}>
            Remove round
          </button>
        )}
      </div>
      {open && <p className="muted small">Fill every spot to save.</p>}
    </form>
  );
}
