import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PLACEMENT_MATCHES } from "../shared/ors";
import { Link } from "../nav";
import { api } from "../session";
import type { OrsHistoryEntry, OrsHistoryPage, PlayerProfile, RatingKind } from "../shared/api";
import { BorderLadder } from "../ui/BorderLadder";
import { HelpTip } from "../ui/HelpTip";
import { Loading } from "../ui/Loading";
import { OrsTimingHelp } from "../ui/OrsTimingHelp";
import { fmtRating, OrsExplainer, MatchPeople, TimeOffNote } from "../ui/Ratings";

// /ratings — your own Ordinal Rating System (ORS) rating: where it stands, how this year went, and a
// graph of every rated match. Only you can see this page.

type Res = ({ ok: true } & OrsHistoryPage) | { ok: false; error: string };

const yearOf = (at: number) => new Date(at).getFullYear();
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${fmtRating(Math.abs(n))}`;
const dayLabel = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** Points won and played from a score like "11–8, 9–11" (your side first). */
function points(score: string): [number, number] {
  let mine = 0;
  let total = 0;
  for (const g of score.split(",")) {
    const [a, b] = g.split(/[–-]/).map((n) => Number(n.trim()));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      mine += a;
      total += a + b;
    }
  }
  return [mine, total];
}

export function OrsPage() {
  const [kind, setKind] = useState<RatingKind>("doubles");
  const [data, setData] = useState<OrsHistoryPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  useEffect(() => {
    api<{ ok: true; profile: PlayerProfile } | { ok: false }>("GET", "/api/profiles/me").then(({ data: d }) => d.ok && setProfile(d.profile), () => {});
  }, []);

  useEffect(() => {
    setData(null);
    api<Res>("GET", `/api/ratings/me/history?kind=${kind}`).then(({ data: d }) => {
      if (!d.ok) return setError(d.error);
      setError(null);
      setData(d);
    });
  }, [kind]);

  const years = useMemo(() => {
    const ys = new Set<number>([new Date().getFullYear()]);
    for (const m of data?.matches ?? []) ys.add(yearOf(m.at));
    return [...ys].sort((a, b) => b - a);
  }, [data]);
  // Default to the latest year you played in.
  useEffect(() => {
    if (!data) return;
    const latest = data.matches.length ? yearOf(data.matches[data.matches.length - 1].at) : new Date().getFullYear();
    setYear((y) => (y !== null && years.includes(y) ? y : latest));
  }, [data, years]);

  const inYear = useMemo(() => (data && year !== null ? data.matches.filter((m) => m.counted && yearOf(m.at) === year) : []), [data, year]);

  return (
    <div className="ors-page">
      <div className="row wrap ors-page-head">
        <div>
          <p className="lp-eyebrow">Ordinal Rating System</p>
          <h1>
            Your ORS{" "}
            <HelpTip label="When does my ORS change?" title="When does my ORS change?">
              <OrsTimingHelp />
            </HelpTip>
          </h1>
          <p className="muted">Only you can see this page.</p>
        </div>
        <div className="row wrap ors-page-controls">
          <div className="row ors-kind" role="group" aria-label="Rating">
            {(["doubles", "singles"] as const).map((k) => (
              <button key={k} type="button" className={`btn small ${kind === k ? "primary" : "ghost"}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {k === "doubles" ? "Doubles" : "Singles"}
              </button>
            ))}
          </div>
          <label className="inline small">
            Year{" "}
            <select value={year ?? ""} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
      {!data && !error && <Loading />}
      {data && year !== null && <OrsBody data={data} year={year} inYear={inYear} />}

      {profile && <BorderLadder profile={profile} />}

      <div className="card ors-page-explainer">
        <OrsExplainer />
        <Link to="/ratings/simulator" className="btn small sim-link">
          Try the ORS simulator
        </Link>
      </div>
    </div>
  );
}

function OrsBody({ data, year, inYear }: { data: OrsHistoryPage; year: number; inYear: OrsHistoryEntry[] }) {
  const word = data.kind === "doubles" ? "doubles" : "singles";
  if (!data.matches.length)
    return (
      <div className="card empty">
        <h2>No {word} rating yet</h2>
        <p className="muted">
          Your {word} ORS starts after your first {PLACEMENT_MATCHES} rated matches: it&apos;s the average of how you played in them. Tournament matches and league games
          both count.
        </p>
        <Link to="/find?type=tournaments" className="btn primary small">
          Find a tournament
        </Link>
      </div>
    );

  const c = data.current;
  // The rating starts when placement ends, so the graph and changes start there too.
  const rated = ratedOnly(inYear);
  const start = rated[0]?.before;
  const end = rated[rated.length - 1]?.after;
  const values = rated.length ? [start!, ...rated.map((m) => m.after)] : [];
  const wins = inYear.filter((m) => m.won).length;
  const [ptsWon, ptsAll] = inYear.reduce(([w, t], m) => {
    const [a, b] = points(m.score);
    return [w + a, t + b];
  }, [0, 0]);
  const last = data.matches[data.matches.length - 1];

  return (
    <>
      <ul className="ors-stats">
        <li className="lp-org-feature featured-stat">
          <span className="ors-stat-label">Current {word} ORS</span>
          <strong className="ors-stat-big">{c && !c.placement ? fmtRating(c.rating) : "NR"}</strong>
          {c?.placement && (
            <span className="muted small">
              Placement: {c.placement.played} of {c.placement.of} matches played. Your ORS shows after match {c.placement.of}.
            </span>
          )}
          {c && !c.placement && (
            <span className="muted small">
              ±{c.deviation.toFixed(2)} · {c.reliability}% reliable{c.provisional ? " · provisional" : ""}
            </span>
          )}
          {c && !c.placement && <TimeOffNote lastPlayedAt={c.lastPlayedAt} />}
          <span className="muted small">
            Last played {dayLabel(last.at)} · {data.matches.filter((m) => m.counted).length} rated matches all time
          </span>
        </li>
        <Stat label={`Change in ${year}`} value={rated.length ? signed(end! - start!) : "—"} tone={rated.length ? (end! > start! ? "up" : end! < start! ? "down" : undefined) : undefined} sub={rated.length ? `${fmtRating(start!)} → ${fmtRating(end!)}` : "No rated matches"} />
        <Stat label={`${year} high`} value={values.length ? fmtRating(Math.max(...values)) : "—"} sub={values.length ? `Low ${fmtRating(Math.min(...values))}` : undefined} />
        <Stat label={`Record in ${year}`} value={inYear.length ? `${wins}–${inYear.length - wins}` : "—"} sub={inYear.length ? `${Math.round((wins / inYear.length) * 100)}% won · ${inYear.length} rated` : undefined} />
        <Stat label="Points won" value={ptsAll ? `${Math.round((ptsWon / ptsAll) * 100)}%` : "—"} sub={ptsAll ? `${ptsWon} of ${ptsAll} in ${year}` : undefined} />
      </ul>

      <section className="card ors-graph-card" aria-labelledby="ors-graph-title">
        <h2 id="ors-graph-title">
          {data.kind === "doubles" ? "Doubles" : "Singles"} ORS in {year}
        </h2>
        {rated.length ? (
          <OrsChart year={year} matches={rated} carried={ratedOnly(data.matches.filter((m) => m.counted && yearOf(m.at) < year)).length > 0} />
        ) : inYear.length ? (
          <p className="muted">Your graph starts when placement is done, after {PLACEMENT_MATCHES} rated matches.</p>
        ) : (
          <p className="muted">No rated {word} matches in {year}.</p>
        )}
      </section>

      {inYear.length > 0 && (
        <section className="card">
          <h2>Rated matches in {year}</h2>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={`Rated matches in ${year}`}>
            <table className="reg-table ors-match-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Event</th>
                  <th>{data.kind === "doubles" ? "Partner · opponents" : "Opponent"}</th>
                  <th>Score</th>
                  <th>Change</th>
                  <th>ORS after</th>
                </tr>
              </thead>
              <tbody>
                {[...inYear].reverse().map((m) => (
                  <tr key={`${m.tournamentId}:${m.matchId}`}>
                    <td>{dayLabel(m.at)}</td>
                    <td>
                      {m.tournament}
                      <span className="muted small"> · {m.event}</span>
                    </td>
                    <td>
                      {m.partner && (
                        <>
                          <MatchPeople h={m} side="partner" /> ·{" "}
                        </>
                      )}
                      vs <MatchPeople h={m} side="opponents" />
                    </td>
                    <td>
                      {m.won ? "W" : "L"} {m.score}
                    </td>
                    {m.placement ? (
                      <td className="muted">
                        Placement {m.placement.match} of {m.placement.of}
                        <span className="small"> · played like {fmtRating(m.placement.performance)}</span>
                      </td>
                    ) : (
                      <td className={m.change > 0 ? "ors-up" : m.change < 0 ? "ors-down" : ""}>{signed(m.change)}</td>
                    )}
                    <td>{!m.placement ? fmtRating(m.after) : m.placement.match === m.placement.of ? `${fmtRating(m.after)} (start)` : "NR"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

/**
 * Matches with a rating to plot: placement matches are left out, except the
 * last one, which sets the starting rating (it starts and ends there).
 */
function ratedOnly(ms: OrsHistoryEntry[]): OrsHistoryEntry[] {
  return ms
    .filter((m) => !m.placement || m.placement.match === m.placement.of)
    .map((m) => (m.placement ? { ...m, before: m.after, change: 0 } : m));
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "up" | "down" }) {
  return (
    <li className="lp-org-feature">
      <span className="ors-stat-label">{label}</span>
      <strong className={`ors-stat-value ${tone === "up" ? "ors-up" : tone === "down" ? "ors-down" : ""}`}>{value}</strong>
      {sub && <span className="muted small">{sub}</span>}
    </li>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Day = { at: number; value: number; change: number; won: number; lost: number; events: string[]; start?: boolean };

/** One point per day of play: the rating at the end of that day. */
function byDay(matches: OrsHistoryEntry[]): Day[] {
  const out: Day[] = [];
  for (const m of matches) {
    const d = new Date(m.at);
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime();
    let day = out[out.length - 1];
    if (!day || day.at !== at) out.push((day = { at, value: m.after, change: 0, won: 0, lost: 0, events: [] }));
    day.value = m.after;
    day.change += m.change;
    if (m.won) day.won++;
    else day.lost++;
    const ev = `${m.tournament} · ${m.event}`;
    if (!day.events.includes(ev)) day.events.push(ev);
  }
  return out;
}

/**
 * The rating across one year, January to December: a point at the end of each
 * day of play, plus where the year started if you were already rated.
 * Hover, tap or the arrow keys show each day.
 */
function OrsChart({ year, matches, carried }: { year: number; matches: OrsHistoryEntry[]; carried: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 260;
  const pad = { l: 52, r: 14, t: 14, b: 28 };
  const plotW = width - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const t0 = new Date(year, 0, 1).getTime();
  const t1 = new Date(year + 1, 0, 1).getTime();
  const days = byDay(matches);
  // Already rated going into the year: the line starts on January 1.
  const pts: Day[] = carried ? [{ at: t0, value: matches[0].before, change: 0, won: 0, lost: 0, events: [], start: true }, ...days] : days;
  const vals = [...pts.map((p) => p.value), matches[0].before];
  // At least a 0.5 window, padded and snapped to 0.25 so the ticks read cleanly.
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const mid = (lo + hi) / 2;
  if (hi - lo < 0.5) [lo, hi] = [mid - 0.25, mid + 0.25];
  lo = Math.floor((lo - 0.05) * 4) / 4;
  hi = Math.ceil((hi + 0.05) * 4) / 4;
  const step = hi - lo > 2 ? 0.5 : 0.25;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);

  const x = (at: number) => pad.l + ((at - t0) / (t1 - t0)) * plotW;
  const y = (v: number) => pad.t + plotH - ((v - lo) / (hi - lo)) * plotH;
  const xs = pts.map((p) => x(p.at));
  const line = pts.map((p, i) => `${i ? "L" : "M"}${xs[i].toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const area = `${line}L${xs[xs.length - 1].toFixed(1)},${pad.t + plotH}L${xs[0].toFixed(1)},${pad.t + plotH}Z`;
  const firstDay = carried ? 1 : 0;

  const nearest = (px: number) => {
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(xs[i] - px) < Math.abs(xs[best] - px)) best = i;
    return best;
  };
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => setHover(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left));
  const onKey = (e: React.KeyboardEvent) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const n = pts.length - 1;
    setHover((h) => {
      if (e.key === "Home") return 0;
      if (e.key === "End") return n;
      if (h === null) return e.key === "ArrowLeft" ? n : 0;
      return Math.min(n, Math.max(0, h + (e.key === "ArrowRight" ? 1 : -1)));
    });
  };
  const h = hover !== null ? pts[hover] : null;
  const lastV = matches[matches.length - 1].after;

  return (
    <div className="dash-chart ors-chart" ref={ref}>
      <svg
        width={width}
        height={H}
        role="img"
        aria-label={`ORS from ${fmtRating(matches[0].before)} to ${fmtRating(lastV)} over ${days.length} days of play in ${year}. Use the arrow keys to step through the days.`}
        tabIndex={0}
        onKeyDown={onKey}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className="dash-grid" />
            <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="dash-tick">
              {t.toFixed(2)}
            </text>
          </g>
        ))}
        {MONTHS.map((mo, i) => {
          const every = plotW < 420 ? 3 : plotW < 700 ? 2 : 1;
          return i % every === 0 ? (
            <text key={mo} x={x(new Date(year, i, 1).getTime())} y={H - 8} className="dash-tick">
              {mo}
            </text>
          ) : null;
        })}
        <line x1={pad.l} x2={width - pad.r} y1={pad.t + plotH} y2={pad.t + plotH} className="dash-axis" />
        {!carried && (
          // Where the rating started, before the first day of play.
          <line x1={pad.l} x2={xs[0]} y1={y(matches[0].before)} y2={y(matches[0].before)} className="ors-start" />
        )}
        {pts.length > 1 && <path d={area} className="ors-area" />}
        <path d={line} className="dash-line" />
        {pts.length <= 120 && pts.slice(firstDay).map((p, i) => <circle key={p.at} cx={xs[i + firstDay]} cy={y(p.value)} r={3.5} className="ors-point" />)}
        {h && hover !== null && (
          <>
            <line x1={xs[hover]} x2={xs[hover]} y1={pad.t} y2={pad.t + plotH} className="dash-cross" />
            <circle cx={xs[hover]} cy={y(h.value)} r={5.5} className="dash-dot" />
          </>
        )}
      </svg>
      {h && hover !== null && (
        <div className="dash-tip ors-tip" style={{ left: xs[hover] > width / 2 ? Math.max(0, xs[hover] - 262) : Math.min(width - 250, xs[hover] + 12), top: 0 }} role="status">
          {h.start ? (
            <>
              <span className="muted small">Start of {year}</span>
              <strong>{fmtRating(h.value)}</strong>
            </>
          ) : (
            <>
              <span className="muted small">{dayLabel(h.at)}</span>
              <strong>
                {fmtRating(h.value)} <span className={h.change > 0.0005 ? "ors-up" : h.change < -0.0005 ? "ors-down" : ""}>({signed(h.change)})</span>
              </strong>
              <span className="small">
                {h.won}–{h.lost} that day
              </span>
              {h.events.map((ev) => (
                <span key={ev} className="muted small">
                  {ev}
                </span>
              ))}
            </>
          )}
        </div>
      )}
      {!carried && <p className="muted small ors-chart-note">The dashed line is where you started: {fmtRating(matches[0].before)}.</p>}
    </div>
  );
}
