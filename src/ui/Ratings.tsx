import { useEffect, useRef, useState } from "react";
import { api } from "../session";
import type { OrsHistoryEntry, OrsSummary, PlayerRatings, RatingKind, RatingsMe } from "../shared/api";
import { GAP_RULE, RELIABLE_AT } from "../shared/ors";

// Ordinal Rating System (ORS) on screen: badges, the account card, and the
// "how it works" explainer.

const KIND_LABEL: Record<RatingKind, string> = { doubles: "Doubles", singles: "Singles" };
export const fmtRating = (r: number) => r.toFixed(3);
const fmtChange = (c: number) => (c > 0 ? `+${c.toFixed(3)}` : c < 0 ? `−${Math.abs(c).toFixed(3)}` : "±0.000");

/** Compact "ORS 3.742 doubles" pill. */
export function OrsBadge({ kind, r }: { kind: RatingKind; r: OrsSummary }) {
  return (
    <span className={`ors-badge${r.provisional ? " provisional" : ""}`} title={`${KIND_LABEL[kind]} ORS · ${r.reliability}% reliable · ${r.matches} rated matches`}>
      <span className="ors-badge-label">ORS {kind === "doubles" ? "D" : "S"}</span>
      <strong>{fmtRating(r.rating)}</strong>
      {r.provisional && <span className="ors-badge-note">provisional</span>}
    </span>
  );
}

/** A tournament's ratings, by player id. */
export function useTournamentRatings(tid: string, refreshKey: unknown) {
  const [ratings, setRatings] = useState<Record<string, PlayerRatings>>({});
  const loaded = useRef(false);
  useEffect(() => {
    let live = true;
    // Ratings are recalculated a moment after results change: wait for that, except on first load.
    const t = setTimeout(
      () =>
        api<{ ok: boolean; players?: Record<string, PlayerRatings> }>("GET", `/api/tournaments/${encodeURIComponent(tid)}/ratings`).then(
          ({ data }) => {
            if (!live || !data.ok) return;
            loaded.current = true;
            setRatings(data.players ?? {});
          },
        ),
      loaded.current ? 2500 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [tid, refreshKey]);
  return ratings;
}

export function PlayerRatingBadges({ ratings }: { ratings: PlayerRatings | undefined }) {
  if (!ratings || (!ratings.doubles && !ratings.singles)) return null;
  return (
    <span className="ors-badges">
      {ratings.doubles && <OrsBadge kind="doubles" r={ratings.doubles} />}
      {ratings.singles && <OrsBadge kind="singles" r={ratings.singles} />}
      {!ratings.linked && <span className="muted small">Guest rating</span>}
    </span>
  );
}

function RatingTile({ kind, r, dupr }: { kind: RatingKind; r: OrsSummary | null; dupr: number | null }) {
  return (
    <div className="ors-tile">
      <span className="muted small">{KIND_LABEL[kind]}</span>
      {r ? (
        <>
          <strong className="ors-tile-rating tabular">{fmtRating(r.rating)}</strong>
          <div className="ors-meter" role="meter" aria-valuenow={r.reliability} aria-valuemin={0} aria-valuemax={100} aria-label="Reliability">
            <span style={{ width: `${r.reliability}%` }} className={r.provisional ? "low" : ""} />
          </div>
          <span className="small muted">
            {r.reliability}% reliable{r.provisional ? " · provisional" : ""} · {r.matches} {r.matches === 1 ? "match" : "matches"}
          </span>
        </>
      ) : (
        <>
          <strong className="ors-tile-rating muted tabular">{dupr != null ? fmtRating(dupr) : "—"}</strong>
          <span className="small muted">{dupr != null ? "Starting point from your DUPR. Play a match to get rated." : "No matches yet."}</span>
        </>
      )}
    </div>
  );
}

function HistoryRow({ h }: { h: OrsHistoryEntry }) {
  const gap = Math.abs(h.mySide - h.theirSide);
  return (
    <li className="ors-history-row">
      <div className="ors-history-main">
        <span>
          <span className={`pill ${h.won ? "pill-ev-live" : ""}`}>{h.won ? "W" : "L"}</span> <strong className="tabular">{h.score}</strong>{" "}
          {h.partner ? `with ${h.partner} ` : ""}vs {h.opponents}
        </span>
        <span className="muted small">
          {h.tournament} · {h.event} · {new Date(h.at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} · {KIND_LABEL[h.kind]}
        </span>
        <span className="muted small">
          {h.counted
            ? `Expected ${Math.round(h.expected * 100)}% of points (${fmtRating(h.mySide)} vs ${fmtRating(h.theirSide)})`
            : h.reason === "gap"
              ? `Didn't count: ${h.won ? "your side was" : "they were"} ${gap.toFixed(2)} higher and won (${GAP_RULE}+ gap rule)`
              : "Didn't count"}
        </span>
      </div>
      <span className={`ors-change tabular ${h.change > 0 ? "up" : h.change < 0 ? "down" : ""}`}>{fmtChange(h.change)}</span>
    </li>
  );
}

/** Your ORS, your DUPR starting point, and recent rated matches. */
export function MyRatingsCard() {
  const [me, setMe] = useState<RatingsMe | null>(null);
  const [form, setForm] = useState({ id: "", doubles: "", singles: "" });
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = (data: RatingsMe) => {
    setMe(data);
    setForm({ id: data.dupr.id ?? "", doubles: data.dupr.doubles?.toString() ?? "", singles: data.dupr.singles?.toString() ?? "" });
  };
  useEffect(() => {
    api<RatingsMe & { ok: boolean }>("GET", "/api/ratings/me").then(({ data }) => data.ok && load(data));
  }, []);
  if (!me) return null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const { data } = await api<(RatingsMe & { ok: true }) | { ok: false; error: string }>("PUT", "/api/ratings/me/dupr", form);
    setBusy(false);
    if (!data.ok) return setError(data.error);
    setError(null);
    setEditing(false);
    load(data);
  };
  const hasDupr = me.dupr.doubles != null || me.dupr.singles != null;

  return (
    <div className="card form ors-card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2>Ordinal Rating (ORS)</h2>
        <OrsExplainer />
      </div>
      <div className="ors-tiles">
        <RatingTile kind="doubles" r={me.doubles} dupr={me.dupr.doubles} />
        <RatingTile kind="singles" r={me.singles} dupr={me.dupr.singles} />
      </div>

      {editing ? (
        <form onSubmit={save} className="ors-dupr-form">
          <p className="muted small">
            Your DUPR is only a starting point: ORS starts you there instead of at 3.500, then your results here take over. Only you can see what you enter. It isn&apos;t
            verified with DUPR.
          </p>
          <label>
            DUPR ID (optional)
            <input value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} placeholder="e.g. 4XK7PQ" maxLength={20} autoCapitalize="characters" />
          </label>
          <div className="field-pair">
            <label>
              Doubles DUPR
              <input inputMode="decimal" type="number" step="0.001" min={2} max={8} value={form.doubles} onChange={(e) => setForm({ ...form, doubles: e.target.value })} placeholder="e.g. 3.742" />
            </label>
            <label>
              Singles DUPR
              <input inputMode="decimal" type="number" step="0.001" min={2} max={8} value={form.singles} onChange={(e) => setForm({ ...form, singles: e.target.value })} placeholder="e.g. 3.510" />
            </label>
          </div>
          {error && <p className="note error">{error}</p>}
          <div className="row gap">
            <button type="submit" className="btn primary small" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" className="btn ghost small" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <p className="small">
          {hasDupr ? (
            <>
              Starting point: DUPR {me.dupr.doubles != null && <>doubles <strong>{fmtRating(me.dupr.doubles)}</strong></>}
              {me.dupr.doubles != null && me.dupr.singles != null && " · "}
              {me.dupr.singles != null && <>singles <strong>{fmtRating(me.dupr.singles)}</strong></>}
              {me.dupr.id && <span className="muted"> (ID {me.dupr.id})</span>}.{" "}
            </>
          ) : (
            <span className="muted">Have a DUPR rating? Add it so ORS starts you at your level instead of 3.500. </span>
          )}
          <button type="button" className="link-button" onClick={() => setEditing(true)}>
            {hasDupr ? "Edit" : "Add your DUPR"}
          </button>
        </p>
      )}

      {me.history.length > 0 && (
        <details className="ors-history" open>
          <summary>Recent rated matches</summary>
          <ul>
            {me.history.slice(0, 15).map((h) => (
              <HistoryRow key={`${h.tournamentId}:${h.matchId}:${h.kind}`} h={h} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function OrsExplainer() {
  return (
    <details className="ors-explainer">
      <summary className="small">How ORS works</summary>
      <div className="small">
        <p>
          ORS is Ordinal&apos;s own rating, on the familiar 2.000–8.000 scale. It&apos;s inspired by how DUPR describes its rating, but it isn&apos;t DUPR and
          isn&apos;t affiliated with it.
        </p>
        <ul>
          <li>
            <strong>Points, not just wins.</strong> Before each match we predict what share of the points each side should win from their ratings (a doubles team is the
            average of its two players). You move by how much you beat or fall short of that. A close loss to a stronger team can raise your rating.
          </li>
          <li>
            <strong>Big gaps.</strong> When one side is {GAP_RULE} or more higher and wins, nobody&apos;s rating changes. Upsets always count.
          </li>
          <li>
            <strong>Reliability.</strong> New players move quickly; the more you play, the steadier your rating gets. Time off lowers reliability so your next matches
            count for more. Under {RELIABLE_AT}% is shown as provisional.
          </li>
          <li>
            <strong>Doubles and singles</strong> are rated separately. Every final, confirmed match in Ordinal counts, and corrected scores are re-rated automatically.
          </li>
        </ul>
      </div>
    </details>
  );
}
