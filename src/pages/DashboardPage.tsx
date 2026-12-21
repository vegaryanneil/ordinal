import { Loading } from "../ui/Loading";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "../nav";
import { api } from "../session";
import {
  formatMoney,
  type DirectorDashboard,
  type PayoutState,
} from "../shared/api";
import { useStore } from "../store";
import { EmptyState } from "../ui/components";

// Director dashboard: money in, sign-ups over time, where payouts go, and CSV
// downloads for the books. Data comes from /registration/dashboard; times are
// bucketed into the viewer's local days here.

const DAY = 86_400_000;

type Point = { at: number; label: string; value: number };

/** Local midnight for a timestamp. */
const dayOf = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const shortDate = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

/**
 * Sums values into local days (or weeks, for long spans) from the first event
 * to today, so quiet days show as zero rather than disappearing.
 */
function buckets(
  events: { at: number; value: number }[],
  today: number,
): { points: Point[]; unit: "day" | "week" } {
  if (!events.length) return { points: [], unit: "day" };
  const first = dayOf(Math.min(...events.map((e) => e.at)));
  const last = Math.max(
    dayOf(today),
    dayOf(Math.max(...events.map((e) => e.at))),
  );
  const unit = (last - first) / DAY > 90 ? "week" : "day";
  const size = unit === "week" ? 7 : 1;
  const points: Point[] = [];
  // Step by calendar days (DST-safe) and group every `size` days.
  for (
    let d = new Date(first);
    d.getTime() <= last;
    d.setDate(d.getDate() + size)
  ) {
    const at = d.getTime();
    points.push({
      at,
      label:
        unit === "week"
          ? `Week of ${shortDate(at)}`
          : new Date(at).toLocaleDateString(undefined, {
              weekday: "short",
              month: "short",
              day: "numeric",
            }),
      value: 0,
    });
  }
  for (const e of events) {
    let i = points.length - 1;
    while (i > 0 && points[i].at > e.at) i--;
    points[i].value += e.value;
  }
  return { points, unit };
}

const running = (points: Point[]) => {
  let n = 0;
  return points.map((p) => ({ ...p, value: (n += p.value) }));
};

/** 0, a round step, …: about four gridlines covering [min, max]. */
function niceTicks(min: number, max: number): number[] {
  const span = Math.max(1, max - Math.min(0, min));
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (
    let v = Math.floor(Math.min(0, min) / step) * step;
    v <= max + step * 0.001;
    v += step
  )
    ticks.push(Math.round(v * 1000) / 1000);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) =>
      setW(Math.max(280, Math.floor(e.contentRect.width))),
    );
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/**
 * One series over time: bars for per-day amounts, a line for running totals.
 * Hover (or tap) shows the day and value; a table view sits under it.
 */
function TimeChart({
  title,
  points,
  mode,
  format,
  unit,
}: {
  title: string;
  points: Point[];
  mode: "bar" | "line";
  format: (v: number) => string;
  unit: "day" | "week";
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 200;
  const pad = { l: 56, r: 12, t: 10, b: 26 };
  const values = points.map((p) => p.value);
  const ticks = niceTicks(Math.min(0, ...values), Math.max(1, ...values));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const plotW = width - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const y = (v: number) => pad.t + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  const band = plotW / Math.max(1, points.length);
  const x = (i: number) => pad.l + band * i + band / 2;
  const barW = Math.max(2, Math.min(28, band - 2)); // 2px gap between neighbouring bars
  const labelEvery = Math.max(
    1,
    Math.ceil(points.length / Math.max(2, Math.floor(plotW / 70))),
  );

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left - pad.l) / band);
    setHover(i >= 0 && i < points.length ? i : null);
  };

  const line = points
    .map(
      (p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`,
    )
    .join("");
  const h = hover !== null ? points[hover] : null;
  const unitWord = unit === "week" ? "week" : "day";

  return (
    <div className="dash-chart" ref={ref}>
      <svg
        width={width}
        height={H}
        role="img"
        aria-label={`${title}, by ${unitWord}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={pad.l}
              x2={width - pad.r}
              y1={y(t)}
              y2={y(t)}
              className={t === 0 ? "dash-axis" : "dash-grid"}
            />
            <text
              x={pad.l - 8}
              y={y(t)}
              dy="0.32em"
              textAnchor="end"
              className="dash-tick"
            >
              {format(t)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          i % labelEvery === 0 ? (
            <text
              key={p.at}
              x={x(i)}
              y={H - 6}
              textAnchor="middle"
              className="dash-tick"
            >
              {shortDate(p.at)}
            </text>
          ) : null,
        )}
        {mode === "bar" ? (
          points.map((p, i) => {
            if (!p.value) return null;
            const top = y(Math.max(0, p.value));
            const bottom = y(Math.min(0, p.value));
            const r = Math.min(4, barW / 2, bottom - top);
            const neg = p.value < 0;
            // Rounded at the data end only; square on the baseline.
            const d = neg
              ? `M${x(i) - barW / 2},${top}h${barW}v${bottom - top - r}q0,${r} -${r},${r}h-${barW - 2 * r}q-${r},0 -${r},-${r}z`
              : `M${x(i) - barW / 2},${bottom}v-${bottom - top - r}q0,-${r} ${r},-${r}h${barW - 2 * r}q${r},0 ${r},${r}v${bottom - top - r}z`;
            return (
              <path
                key={p.at}
                d={d}
                className={`dash-bar ${neg ? "neg" : ""} ${hover === i ? "on" : ""}`}
              />
            );
          })
        ) : (
          <>
            <path d={line} className="dash-line" />
            {h && hover !== null && (
              <circle
                cx={x(hover)}
                cy={y(h.value)}
                r={4.5}
                className="dash-dot"
              />
            )}
          </>
        )}
        {h && hover !== null && mode === "line" && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={pad.t}
            y2={pad.t + plotH}
            className="dash-cross"
          />
        )}
      </svg>
      {h && hover !== null && (
        <div
          className="dash-tip"
          style={{
            left: Math.min(width - 150, Math.max(0, x(hover) - 70)),
            top: 0,
          }}
        >
          <span className="muted small">{h.label}</span>
          <strong>{format(h.value)}</strong>
        </div>
      )}
      <details className="dash-table small">
        <summary>Show as a table</summary>
        <table className="reg-table">
          <thead>
            <tr>
              <th>{unit === "week" ? "Week" : "Day"}</th>
              <th>{title}</th>
            </tr>
          </thead>
          <tbody>
            {points
              .filter((p) => p.value !== 0 || mode === "line")
              .map((p) => (
                <tr key={p.at}>
                  <td>{p.label}</td>
                  <td>{format(p.value)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function ChartCard({
  title,
  help,
  events,
  format,
  now,
}: {
  title: string;
  help: string;
  events: { at: number; value: number }[];
  format: (v: number) => string;
  now: number;
}) {
  const [mode, setMode] = useState<"daily" | "total">("daily");
  const { points, unit } = useMemo(() => buckets(events, now), [events, now]);
  return (
    <div className="card dash-card">
      <div className="dash-card-head">
        <div>
          <h2>{title}</h2>
          <p className="muted small">{help}</p>
        </div>
        <div
          className="segmented"
          role="group"
          aria-label={`${title}: per ${unit} or running total`}
        >
          <button
            type="button"
            className={mode === "daily" ? "on" : ""}
            onClick={() => setMode("daily")}
          >
            Per {unit}
          </button>
          <button
            type="button"
            className={mode === "total" ? "on" : ""}
            onClick={() => setMode("total")}
          >
            Running total
          </button>
        </div>
      </div>
      {points.length ? (
        <TimeChart
          title={title}
          points={mode === "daily" ? points : running(points)}
          mode={mode === "daily" ? "bar" : "line"}
          format={format}
          unit={unit}
        />
      ) : (
        <p className="muted">Nothing yet.</p>
      )}
    </div>
  );
}

const PAYOUT_COPY: Record<
  PayoutState,
  { label: string; cls: string; text: string }
> = {
  ready: {
    label: "Payouts on",
    cls: "pill-ready",
    text: "Card payments go straight to the club's Stripe account, and Stripe pays them out to the club's bank.",
  },
  incomplete: {
    label: "Setup unfinished",
    cls: "pill-called",
    text: "The club started Stripe setup but hasn't finished it. Players can't pay by card until it's done.",
  },
  none: {
    label: "Not set up",
    cls: "pill-final",
    text: "The club hasn't connected a Stripe account yet. Players can't pay by card until it does.",
  },
};

export function DashboardPage() {
  const { tid, can, now } = useStore();
  const [data, setData] = useState<DirectorDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const allowed = can("registration.desk");
  const base = `/api/tournaments/${encodeURIComponent(tid)}/registration`;

  useEffect(() => {
    if (!allowed) return;
    const load = () =>
      api<{ ok: boolean; error?: string; dashboard?: DirectorDashboard }>(
        "GET",
        `${base}/dashboard`,
      ).then(({ data }) =>
        data.ok && data.dashboard
          ? setData(data.dashboard)
          : setError(data.error ?? "Couldn't load the dashboard."),
      );
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [base, allowed]);

  const money = useMemo(
    () =>
      data
        ? (v: number) => formatMoney(Math.round(v), data.currency)
        : (v: number) => String(v),
    [data],
  );
  const signups = useMemo(
    () => (data ? data.signups.map((at) => ({ at, value: 1 })) : []),
    [data],
  );
  // Net per day: payments in, refunds out.
  const revenue = useMemo(
    () =>
      data
        ? [
            ...data.payments.map((p) => ({ at: p.at, value: p.cents })),
            ...data.refunds.map((r) => ({ at: r.at, value: -r.cents })),
          ]
        : [],
    [data],
  );

  if (!allowed)
    return (
      <EmptyState>
        Only this tournament&apos;s staff can see the dashboard.
      </EmptyState>
    );
  if (error) return <EmptyState>{error}</EmptyState>;
  if (!data) return <Loading label="Adding up the numbers…" />;

  const m = data.money;
  const r = data.registrations;
  const payout = data.payout.club ? PAYOUT_COPY[data.payout.club.state] : null;
  const count = (n: number) => String(Math.round(n));

  return (
    <section className="dash">
      <div className="page-head">
        <h1>Dashboard</h1>
        <span className="row gap">
          <a
            className="btn small"
            href={`${base}/export/registrations.csv`}
            download
          >
            Registrations CSV
          </a>
          <a
            className="btn small"
            href={`${base}/export/payments.csv`}
            download
          >
            Payments CSV
          </a>
          <Link to="/director" className="small">
            ‹ Director
          </Link>
        </span>
      </div>

      <div className="stats">
        <div className="card stat">
          <span className="muted small">Collected</span>
          <strong>{money(m.netCents)}</strong>
          <span className="muted small">
            {money(m.grossCents)} taken
            {m.refundedCents > 0 ? ` · ${money(m.refundedCents)} refunded` : ""}
          </span>
        </div>
        <div className="card stat">
          <span className="muted small">Still owed</span>
          <strong>{money(m.outstandingCents)}</strong>
          <span className="muted small">By players holding spots</span>
        </div>
        <div className="card stat">
          <span className="muted small">Teams</span>
          <strong>
            {r.teams}
            <span className="muted dash-of"> / {r.spots} spots</span>
          </strong>
          <span className="muted small">
            {r.confirmed} confirmed · {r.players} players
          </span>
        </div>
        <div className="card stat">
          <span className="muted small">Waitlist</span>
          <strong>{r.waitlisted}</strong>
          <span className="muted small">{r.withdrawn} withdrawn</span>
        </div>
      </div>

      <div className="dash-grid-2">
        <ChartCard
          title="Sign-ups"
          help="Teams that signed up, including ones that later dropped out."
          events={signups}
          format={count}
          now={now}
        />
        <ChartCard
          title="Revenue"
          help="Payments taken, less refunds, by the day they happened."
          events={revenue}
          format={money}
          now={now}
        />
      </div>

      <div className="card dash-card">
        <div className="dash-card-head">
          <h2>Payouts</h2>
          {payout && (
            <span className={`pill ${payout.cls}`}>{payout.label}</span>
          )}
        </div>
        {data.payout.club ? (
          <p className="small">
            {data.payout.club.name}: {payout!.text}{" "}
            <Link to={`/clubs/${data.payout.club.slug}`}>
              {data.payout.club.state === "ready"
                ? "Open Stripe from the club page"
                : "Finish setup on the club page"}
            </Link>
          </p>
        ) : (
          <p className="small muted">
            This tournament isn&apos;t run by a club, so card payments go to the
            site&apos;s own Stripe account.{" "}
            {data.paymentsMode === "off" &&
              "Online payment is off; players pay at the desk."}
          </p>
        )}
        <table className="reg-table dash-money">
          <tbody>
            <tr>
              <td>Paid online</td>
              <td>{money(m.onlineCents)}</td>
            </tr>
            <tr>
              <td>Paid at the desk (cash, kept by you)</td>
              <td>{money(m.deskCents)}</td>
            </tr>
            {data.payout.club && (
              <>
                <tr>
                  <td>Ordinal fee</td>
                  <td>{m.feesCents ? `−${money(m.feesCents)}` : money(0)}</td>
                </tr>
                <tr className="total">
                  <td>Sent to {data.payout.club.name}&apos;s Stripe account</td>
                  <td>{money(data.payout.toClubCents)}</td>
                </tr>
              </>
            )}
          </tbody>
        </table>
        <p className="muted small">
          Stripe&apos;s own card fees and payout timing are shown in Stripe.
          Refunds are already taken off these amounts.
        </p>
      </div>

      <div className="card dash-card">
        <div className="dash-card-head">
          <h2>Divisions</h2>
          <Link to="/director/registration" className="small">
            Manage registration
          </Link>
        </div>
        {data.divisions.length ? (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Divisions table"
          >
            <table className="reg-table">
              <thead>
                <tr>
                  <th>Division</th>
                  <th>Spots filled</th>
                  <th>Confirmed</th>
                  <th>Waitlist</th>
                  <th>Collected</th>
                </tr>
              </thead>
              <tbody>
                {data.divisions.map((d) => (
                  <tr key={d.id}>
                    <td>
                      {d.name}
                      {d.drawn && <span className="muted small"> · drawn</span>}
                    </td>
                    <td>
                      <div className="dash-fill" aria-hidden="true">
                        <div
                          style={{
                            width: `${Math.min(100, (d.teams / Math.max(1, d.maxTeams)) * 100)}%`,
                          }}
                        />
                      </div>
                      {d.teams}/{d.maxTeams}
                    </td>
                    <td>{d.confirmed}</td>
                    <td>{d.waitlisted}</td>
                    <td>{money(d.collectedCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No divisions yet.</p>
        )}
      </div>
    </section>
  );
}
