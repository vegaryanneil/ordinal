import { useState } from "react";
import { Link } from "../nav";
import { LEGAL_PATHS } from "../shared/legal";
import { formatMoney, type DivisionPrize } from "../shared/api";
import { DEFAULT_PRIZE, describeSplits, parseSplits, placeLabel, type EventPrize, type PrizeConfig } from "../shared/prize";

/** "Prize money · Pool $840 so far: 1st $420 · 2nd $252 · 3rd $168" */
export function PrizeLine({ prize, currency, drawn }: { prize: DivisionPrize | null | undefined; currency: string; drawn?: boolean }) {
  if (!prize) return null;
  return (
    <p className="prize-line small">
      <span className="prize-badge">Prize money</span>{" "}
      {prize.poolCents > 0 ? (
        <>
          Pool {formatMoney(prize.poolCents, currency)}
          {drawn ? "" : " so far"}: {prize.payouts.map((c, i) => `${placeLabel(i)} ${formatMoney(c, currency)}`).join(" · ")}
        </>
      ) : (
        <>{describeSplits(prize.splits)} of the pool</>
      )}
      {!drawn && prize.fullPoolCents > prize.poolCents && <span className="muted"> · up to {formatMoney(prize.fullPoolCents, currency)} if full</span>}{" "}
      <Link to={LEGAL_PATHS.prize} className="muted">
        Rules
      </Link>
    </p>
  );
}

/** Director's on/off switch and settings for a division's prize money. */
export function PrizeEditor({
  value,
  currency,
  feeCents,
  disabled,
  save,
}: {
  value: DivisionPrize | null;
  currency: string;
  feeCents: number;
  disabled?: boolean;
  save: (p: PrizeConfig | null) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [percent, setPercent] = useState("");
  const [splits, setSplits] = useState("");
  const [busy, setBusy] = useState(false);
  const open = () => {
    const v = value ?? DEFAULT_PRIZE;
    setPercent(String(v.poolPercent));
    setSplits(v.splits.join("/"));
    setEditing(true);
  };
  const submit = async (cfg: PrizeConfig | null) => {
    setBusy(true);
    const ok = await save(cfg);
    setBusy(false);
    if (ok) setEditing(false);
  };

  if (!editing)
    return (
      <div className="row small elig-summary">
        <span className="prize-badge">Prize money</span>
        {value ? (
          <span>
            {value.poolPercent}% of division fees · {describeSplits(value.splits)}
            {value.poolCents > 0 && <> · pool {formatMoney(value.poolCents, currency)} so far</>}
          </span>
        ) : (
          <span className="muted">Off</span>
        )}
        {!disabled && (
          <button type="button" className="btn small ghost" onClick={open}>
            {value ? "Edit" : "Make this a moneyball division"}
          </button>
        )}
      </div>
    );

  const pct = Number(percent);
  const perPlayer = Number.isFinite(pct) ? Math.floor((feeCents * pct) / 100) : 0;
  return (
    <form
      className="form elig-edit"
      onSubmit={(e) => {
        e.preventDefault();
        submit({ poolPercent: pct, splits: parseSplits(splits) });
      }}
    >
      <div className="row wrap">
        <label>
          Share of division fees into the pool (%)
          <input type="number" min={1} max={100} step={1} required value={percent} onChange={(e) => setPercent(e.target.value)} />
        </label>
        <label>
          Split by place (1st/2nd/3rd)
          <input value={splits} required placeholder="50/30/20" onChange={(e) => setSplits(e.target.value)} />
        </label>
      </div>
      <p className="muted small">
        {feeCents > 0
          ? `${formatMoney(perPlayer, currency)} of each player's ${formatMoney(feeCents, currency)} fee goes to the pool. `
          : "This division is free, so the pool stays at $0 until you set a fee. "}
        The pool grows as players pay and is locked when you draw the bracket. Ordinal shows the winnings; you pay the winners yourself.
      </p>
      <div className="row">
        <button type="submit" className="btn small primary" disabled={busy}>
          {busy ? "Saving…" : "Save prize money"}
        </button>
        {value && (
          <button type="button" className="btn small ghost danger" disabled={busy} onClick={() => submit(null)}>
            Turn off
          </button>
        )}
        <button type="button" className="btn small ghost" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The frozen pool on a drawn bracket. */
export function EventPrizeLine({ prize }: { prize: EventPrize | undefined }) {
  if (!prize) return null;
  return (
    <p className="prize-line small">
      <span className="prize-badge">Prize money</span> Pool {formatMoney(prize.poolCents, prize.currency)}:{" "}
      {prize.payouts.map((c, i) => `${placeLabel(i)} ${formatMoney(c, prize.currency)}`).join(" · ")}
    </p>
  );
}
