import { Fragment, useEffect, useRef, useState } from "react";
import { Link } from "../nav";
import { api } from "../session";
import { OrsTimingHelp } from "./OrsTimingHelp";
import { PersonLink, PersonLinks } from "./PlayerLink";
import type { OrsHistoryEntry, OrsSummary, OrsTag, PersonRef, PlayerAccounts, PlayerRatings, RatingKind, RatingsMe } from "../shared/api";
import { IDLE_MAX_DROP, idleDrop, RECENT_MATCHES, FULL_WEIGHT_POINTS, HALF_WEIGHT_GAP, OUTCOME_POINTS, reliability, RELIABLE_AT, type MatchExplanation, PLACEMENT_MATCHES, PLACEMENT_RANGE } from "../shared/ors";

// Ordinal Rating System (ORS) on screen: badges, the account card, and the
// "how it works" explainer.

const KIND_LABEL: Record<RatingKind, string> = { doubles: "Doubles", singles: "Singles" };
export const fmtRating = (r: number) => r.toFixed(3);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const TREND_NOTE: Record<OrsSummary["trend"], string> = {
  moving: "results have been surprising lately, so it's adapting faster",
  normal: "",
  steady: "results have been consistent, so it's settling",
};
export const fmtChange = (c: number) => (c > 0 ? `+${c.toFixed(3)}` : c < 0 ? `−${Math.abs(c).toFixed(3)}` : "±0.000");

/** Compact "ORS 3.742 doubles" pill. */
export function OrsBadge({ kind, r }: { kind: RatingKind; r: OrsSummary }) {
  return (
    <span
      className={`ors-badge${r.provisional ? " provisional" : ""}`}
      title={`${KIND_LABEL[kind]} ORS ${fmtRating(r.rating)} ± ${r.deviation.toFixed(2)} · ${r.reliability}% reliable · ${r.matches} rated matches${TREND_NOTE[r.trend] ? ` · ${TREND_NOTE[r.trend]}` : ""}`}
    >
      <span className="ors-badge-label">ORS {kind === "doubles" ? "D" : "S"}</span>
      <strong>{fmtRating(r.rating)}</strong>
      {r.provisional && <span className="ors-badge-note">provisional</span>}
    </span>
  );
}

/** The same pill with only the rating: a private player's. */
export function CurrentRating({ kind, tag }: { kind: RatingKind; tag: OrsTag }) {
  if (!tag) return null;
  return (
    <span className={`ors-badge${tag.provisional ? " provisional" : ""}`} title={`${KIND_LABEL[kind]} ORS ${fmtRating(tag.rating)}`}>
      <span className="ors-badge-label">ORS {kind === "doubles" ? "D" : "S"}</span>
      <strong>{fmtRating(tag.rating)}</strong>
      {tag.provisional && <span className="ors-badge-note">provisional</span>}
    </span>
  );
}

/** Which rating to show for a player: the given kind, or (no kind) doubles then singles. */
export function pickRating(r: PlayerRatings | undefined, kind?: RatingKind): { kind: RatingKind; r: OrsSummary } | null {
  if (!r) return null;
  if (kind) return r[kind] ? { kind, r: r[kind]! } : null;
  return r.doubles ? { kind: "doubles", r: r.doubles } : r.singles ? { kind: "singles", r: r.singles } : null;
}

/** Small rating shown right after a name. "NR" = not rated yet. */
export function RatingTag({ tag, kind }: { tag: { rating: number; provisional: boolean } | null | undefined; kind?: RatingKind }) {
  const what = kind ? `${KIND_LABEL[kind]} ORS` : "ORS";
  if (!tag) return <span className="ors-tag nr" title={`${what}: not rated yet (no finished matches)`}>NR</span>;
  return (
    <span className={`ors-tag${tag.provisional ? " provisional" : ""}`} title={`${what} ${fmtRating(tag.rating)}${tag.provisional ? " · provisional (few matches)" : ""}`}>
      {tag.rating.toFixed(2)}
    </span>
  );
}

/** "Ana 3.64 / Ben NR": names with their ratings, each a link to the player's profile. */
export function NameList({ names, people, ratings, sep, kind }: { names: string[]; people?: PersonRef[]; ratings?: ({ rating: number; provisional: boolean } | null)[]; sep: string; kind?: RatingKind }) {
  return (
    <>
      {names.map((n, i) => (
        <Fragment key={i}>
          {i > 0 && sep}
          <PersonLink person={people?.[i]}>{n}</PersonLink>
          {ratings && <RatingTag tag={ratings[i]} kind={kind} />}
        </Fragment>
      ))}
    </>
  );
}

/** RatingTag for a tournament player, from the store's ratings map. */
export function PlayerRatingTag({ ratings, kind }: { ratings: PlayerRatings | undefined; kind?: RatingKind }) {
  const p = pickRating(ratings, kind);
  return <RatingTag tag={p ? { rating: p.r.rating, provisional: p.r.provisional } : null} kind={p?.kind ?? kind} />;
}

/** A tournament's ratings and the accounts behind its players, by player id. */
export function useTournamentRatings(tid: string, refreshKey: unknown) {
  const [ratings, setRatings] = useState<Record<string, PlayerRatings>>({});
  const [accounts, setAccounts] = useState<PlayerAccounts | null>(null);
  const loaded = useRef(false);
  useEffect(() => {
    let live = true;
    // Ratings are recalculated a moment after results change: wait for that, except on first load.
    const t = setTimeout(
      () =>
        api<{ ok: boolean; players?: Record<string, PlayerRatings>; accounts?: PlayerAccounts }>("GET", `/api/tournaments/${encodeURIComponent(tid)}/ratings`).then(
          ({ data }) => {
            if (!live) return;
            if (!data.ok) return setAccounts((a) => a ?? {});
            loaded.current = true;
            setRatings(data.players ?? {});
            setAccounts(data.accounts ?? {});
          },
          () => live && setAccounts((a) => a ?? {}),
        ),
      loaded.current ? 2500 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [tid, refreshKey]);
  return { ratings, accounts };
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

/** Says so when a rating has eased down because its player hasn't played in a year or more. */
export function TimeOffNote({ lastPlayedAt }: { lastPlayedAt: number | null }) {
  const drop = lastPlayedAt == null ? 0 : idleDrop((Date.now() - lastPlayedAt) / 86_400_000);
  if (!drop) return null;
  return <span className="small muted">Down {fmtRating(drop)} from time off. Your next match stops the slide.</span>;
}

function RatingTile({ kind, r, dupr }: { kind: RatingKind; r: OrsSummary | null; dupr: number | null }) {
  return (
    <div className="ors-tile">
      <span className="muted small">{KIND_LABEL[kind]}</span>
      {r?.placement ? (
        <>
          <strong className="ors-tile-rating muted tabular">NR</strong>
          <div className="ors-meter" role="meter" aria-valuenow={r.placement.played} aria-valuemin={0} aria-valuemax={r.placement.of} aria-label="Placement matches played">
            <span style={{ width: `${(r.placement.played / r.placement.of) * 100}%` }} className="low" />
          </div>
          <span className="small muted">
            Placement: {r.placement.played} of {r.placement.of} matches played. Your ORS is the average of how you played in all {r.placement.of}.
          </span>
        </>
      ) : r ? (
        <>
          <strong className="ors-tile-rating tabular">{fmtRating(r.rating)}</strong>
          <div className="ors-meter" role="meter" aria-valuenow={r.reliability} aria-valuemin={0} aria-valuemax={100} aria-label="Reliability">
            <span style={{ width: `${r.reliability}%` }} className={r.provisional ? "low" : ""} />
          </div>
          <span className="small muted">
            ± {r.deviation.toFixed(2)} · {r.reliability}% reliable{r.provisional ? " · provisional" : ""} · {r.matches} {r.matches === 1 ? "match" : "matches"}
          </span>
          <TimeOffNote lastPlayedAt={r.lastPlayedAt} />
          {r.trend !== "normal" && <span className={`small ors-trend ${r.trend}`}>{r.trend === "moving" ? "↗ Adapting faster" : "• Settling"}: {TREND_NOTE[r.trend]}</span>}
        </>
      ) : (
        <>
          <strong className="ors-tile-rating muted tabular">{dupr != null ? fmtRating(dupr) : "—"}</strong>
          <span className="small muted">
            {dupr != null ? "Your DUPR stands in until you're placed. " : ""}
            Your ORS shows after {PLACEMENT_MATCHES} rated matches.
          </span>
        </>
      )}
    </div>
  );
}

/** A rated match's partner or opponents, linked when we know who they are. */
export function MatchPeople({ h, side }: { h: OrsHistoryEntry; side: "partner" | "opponents" }) {
  const list = side === "partner" ? (h.people?.partner ? [h.people.partner] : []) : (h.people?.opponents ?? []);
  return list.length ? <PersonLinks people={list} sep=" & " /> : <>{h[side]}</>;
}

function HistoryRow({ h }: { h: OrsHistoryEntry }) {
  return (
    <li className="ors-history-row">
      <div className="ors-history-line">
        <div className="ors-history-main">
          <span>
            <span className={`pill ${h.won ? "pill-ev-live" : ""}`}>{h.won ? "W" : "L"}</span> <strong className="tabular">{h.score}</strong>{" "}
            {h.partner && (
              <>
                with <MatchPeople h={h} side="partner" />{" "}
              </>
            )}
            vs <MatchPeople h={h} side="opponents" />
          </span>
          <span className="muted small">
            {h.tournament} · {h.event} · {new Date(h.at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} · {KIND_LABEL[h.kind]}
          </span>
          {h.why?.placement ? (
            <span className="muted small">
              {h.why.placement.match < h.why.placement.of
                ? `Placement match ${h.why.placement.match} of ${h.why.placement.of}: you played like ${fmtRating(h.why.placement.performance)}.`
                : `Placement done: you played like ${fmtRating(h.why.placement.performance)}, so your starting ORS is ${fmtRating(h.after)}, the average of all ${h.why.placement.of}.`}
            </span>
          ) : h.why ? (
            <WhySummary w={h.why} />
          ) : <span className="muted small">{h.counted ? `Expected ${pct(h.expected)} (${fmtRating(h.mySide)} vs ${fmtRating(h.theirSide)})` : "Didn't count"}</span>}
        </div>
        {h.why?.placement ? (
          <span className="ors-change tabular">
            {h.why.placement.match}/{h.why.placement.of}
          </span>
        ) : (
          <span className={`ors-change tabular ${h.change > 0 ? "up" : h.change < 0 ? "down" : ""}`}>{fmtChange(h.change)}</span>
        )}
      </div>
      {h.why && !h.why.placement && <WhyDetails w={h.why} change={h.change} doubles={h.kind === "doubles"} />}
    </li>
  );
}

/** One line: what was expected and what happened. */
function WhySummary({ w }: { w: MatchExplanation }) {
  const diff = w.actual - w.expected;
  const verdict = Math.abs(diff) < 0.02 ? "about as expected" : diff > 0 ? "better than expected" : "below expectations";
  return (
    <span className="small">
      Expected {pct(w.expectedPoints)} of points ({pct(w.winChance)} to win) · you won {pct(w.pointShare)}: <strong>{verdict}</strong>
    </span>
  );
}

/** The full breakdown of one change. */
function WhyDetails({ w, change, doubles }: { w: MatchExplanation; change: number; doubles: boolean }) {
  return (
    <details className="ors-why">
      <summary className="small">Why {fmtChange(change)}?</summary>
      <ol className="small">
        <li>
          <strong>Matchup.</strong> {doubles ? "Your team" : "You"} {fmtRating(w.mySide)} vs {fmtRating(w.theirSide)}
          {doubles ? " (each team is its partners' average)" : ""}.
        </li>
        <li>
          <strong>Expected result {pct(w.expected)}.</strong> {pct(w.expectedPoints)} of the points and a {pct(w.winChance)} chance to win, combined{" "}
          {Math.round(OUTCOME_POINTS * 100)}/{Math.round((1 - OUTCOME_POINTS) * 100)}.
        </li>
        <li>
          <strong>Actual result {pct(w.actual)}.</strong> You won {pct(w.pointShare)} of the points{w.actual > OUTCOME_POINTS * w.pointShare + 0.001 ? ", plus the win" : ""}.
        </li>
        <li>
          <strong>Match weight {pct(w.weight)}.</strong> Length {pct(w.formatWeight)}
          {w.formatWeight < 1 ? ` (a full-weight match is about ${FULL_WEIGHT_POINTS} points)` : ""} × competitiveness {pct(w.competitivenessWeight)}
          {w.competitivenessWeight < 0.98 ? " (a lopsided matchup tells us less)" : w.mySide !== w.theirSide && Math.abs(w.mySide - w.theirSide) >= 0.3 ? " (surprises always count in full)" : ""}.
        </li>
        <li>
          <strong>Certainty.</strong> Going in, your rating was ± {w.deviationBefore.toFixed(2)} ({reliability(w.deviationBefore)}% reliable); the less sure we are, the more a
          match moves you. Afterwards ± {w.deviationAfter.toFixed(2)}.
        </li>
        {doubles && (
          <li>
            <strong>Team credit {w.teamShare.toFixed(2)}×.</strong>{" "}
            {Math.abs(w.teamShare - 1) < 0.05
              ? "You and your partner were about equally certain, so you split the team's change evenly."
              : w.teamShare > 1
                ? "We were less sure of your rating than your partner's, so you took more of the team's change."
                : "We were surer of your rating than your partner's, so they took more of the team's change."}
          </li>
        )}
        {!!w.eased && (
          <li>
            <strong>Time off.</strong> Your rating had eased down {fmtRating(w.eased)} before this match, after a year or more without one. That isn&apos;t part of the{" "}
            {fmtChange(change)}.
          </li>
        )}
        {!!w.faded && (
          <li>
            <strong>This match {fmtChange(change - w.faded)}, older matches {fmtChange(w.faded)}.</strong> Only your last {RECENT_MATCHES} matches count, and each counts a little
            less with every new one you play.
          </li>
        )}
      </ol>
    </details>
  );
}

/** Gender: only used for a heads-up on men's and women's divisions; never blocks. Null = prefer not to say. */
function GenderRow({ value, onSaved }: { value: RatingsMe["gender"]; onSaved: (data: RatingsMe) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (gender: string) => {
    setBusy(true);
    const { data } = await api<(RatingsMe & { ok: true }) | { ok: false; error: string }>("PUT", "/api/ratings/me/gender", { gender: gender || null });
    setBusy(false);
    if (!data.ok) return setError(data.error);
    setError(null);
    onSaved(data);
  };
  return (
    <div className="gender-row small">
      <label>
        Gender
        <select value={value ?? ""} disabled={busy} onChange={(e) => save(e.target.value)}>
          <option value="">Prefer not to say</option>
          <option value="male">Male</option>
          <option value="female">Female</option>
        </select>
      </label>
      <span className="muted">
        Only used to point you to men&apos;s, women&apos;s and mixed divisions. You can still enter any division.
      </span>
      {error && <p className="note error" role="alert">{error}</p>}
    </div>
  );
}

/** Date of birth: only used to check divisions' age limits. */
function BirthDateRow({ value, onSaved }: { value: string | null; onSaved: (data: RatingsMe) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const { data } = await api<(RatingsMe & { ok: true }) | { ok: false; error: string }>("PUT", "/api/ratings/me/birth-date", { birthDate: draft || null });
    if (!data.ok) return setError(data.error);
    setError(null);
    setEditing(false);
    onSaved(data);
  };
  if (editing)
    return (
      <form onSubmit={save} className="ors-dupr-form">
        <label>
          Date of birth
          <input type="date" value={draft} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDraft(e.target.value)} />
        </label>
        <p className="muted small">Only used to check age limits (e.g. 50+ divisions) when you register. Directors don&apos;t see it.</p>
        {error && <p className="note error" role="alert">{error}</p>}
        <div className="row gap">
          <button type="submit" className="btn primary small">
            Save
          </button>
          <button type="button" className="btn ghost small" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      </form>
    );
  return (
    <p className="small">
      {value ? (
        <>
          Date of birth <strong>{new Date(`${value}T12:00`).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}</strong>, for age-limited
          divisions.{" "}
        </>
      ) : (
        <span className="muted">Playing age-limited divisions (like 50+)? </span>
      )}
      <button
        type="button"
        className="btn small ghost"
        onClick={() => {
          setDraft(value ?? "");
          setEditing(true);
        }}
      >
        {value ? "Edit" : "Add date of birth"}
      </button>
    </p>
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
        <Link to="/ratings" className="btn small">
          Stats and graph
        </Link>
      </div>
      <div className="ors-tiles">
        <RatingTile kind="doubles" r={me.doubles} dupr={me.dupr.doubles} />
        <RatingTile kind="singles" r={me.singles} dupr={me.dupr.singles} />
      </div>
      <OrsExplainer />

      {editing ? (
        <form onSubmit={save} className="ors-dupr-form">
          <p className="muted small">
            Your DUPR stands in for you during your {PLACEMENT_MATCHES} placement matches, so opponents and partners are rated fairly. Your ORS itself comes from how you
            play. Only you can see what you enter. It isn&apos;t verified with DUPR.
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
          {error && <p className="note error" role="alert">{error}</p>}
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
              Stand-in while placing: DUPR {me.dupr.doubles != null && <>doubles <strong>{fmtRating(me.dupr.doubles)}</strong></>}
              {me.dupr.doubles != null && me.dupr.singles != null && " · "}
              {me.dupr.singles != null && <>singles <strong>{fmtRating(me.dupr.singles)}</strong></>}
              {me.dupr.id && <span className="muted"> (ID {me.dupr.id})</span>}.{" "}
            </>
          ) : (
            <span className="muted">Have a DUPR rating? Add it so it stands in for you during placement, instead of 3.500. </span>
          )}
          <button type="button" className="btn small ghost" onClick={() => setEditing(true)}>
            {hasDupr ? "Edit" : "Add your DUPR"}
          </button>
        </p>
      )}

      <BirthDateRow value={me.birthDate} onSaved={load} />
      <GenderRow value={me.gender} onSaved={load} />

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
          ORS is Ordinal&apos;s own rating on the familiar 2.000–8.000 scale. It blends three proven ideas: UTR&apos;s focus on the score and the opponent, Glicko-2&apos;s
          math for certainty and volatility, and TrueSkill&apos;s way of sharing credit inside a team. It isn&apos;t affiliated with DUPR, UTR, Glicko or TrueSkill.
        </p>
        <ul>
          <li>
            <strong>The score matters, not just the win.</strong> Before each match we predict your share of the points and your chance to win. Your result is{" "}
            {Math.round(OUTCOME_POINTS * 100)}% points won and {Math.round((1 - OUTCOME_POINTS) * 100)}% the win itself. Beat the prediction and you go up. A close loss to a
            much stronger side can raise your rating.
          </li>
          <li>
            <strong>Some matches tell us more.</strong> Longer matches count more than a single short game. A lopsided matchup counts less (half weight at a{" "}
            {HALF_WEIGHT_GAP} gap), unless the underdog beats expectations: surprises always count in full.
          </li>
          <li>
            <strong>Placement.</strong> Your first {PLACEMENT_MATCHES} rated matches place you. Each shows the rating you played at against those opponents (at most{" "}
            {PLACEMENT_RANGE} away from them, so one blowout can&apos;t run away with it). Your starting ORS is the average. Until then you show as NR.
          </li>
          <li>
            <strong>Recent form.</strong> Only your last {RECENT_MATCHES} matches count. Your newest counts the most, and each one counts a little less with every new match
            until it drops out.
          </li>
          <li>
            <strong>Reliability sets the size of the swing.</strong> The less sure we are of your rating, the more a match moves it. The closer you get to 100%, the smaller the
            swing. Under {RELIABLE_AT}% is shown as provisional.
          </li>
          <li>
            <strong>Time off.</strong> Reliability halves with every year away, a little each day. That makes your old matches count for less and your next ones count for more.
            Your rating itself holds for a year. After that it eases down once a month, by less each time, and never by more than {IDLE_MAX_DROP} in all. Playing again stops
            it.
          </li>
          <li>
            <strong>Adapts to change.</strong> After each day of play we check whether your results keep surprising us (volatility). If they do, your rating is allowed to
            move faster; if they&apos;re consistent, it settles.
          </li>
          <li>
            <strong>Doubles teams.</strong> A team is its partners&apos; average. The team&apos;s change is shared by certainty: if we know less about one partner, they take
            more of the change. Doubles and singles are rated separately.
          </li>
          <li>
            <strong>When it changes.</strong>
            <OrsTimingHelp />
          </li>
          <li>
            <strong>Always explained.</strong> Every rated match on your Account page has a &quot;Why?&quot; breakdown. Corrected scores are re-rated automatically.
          </li>
        </ul>
      </div>
    </details>
  );
}
