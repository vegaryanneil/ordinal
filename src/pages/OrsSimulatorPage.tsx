import { useState } from "react";
import { Link } from "../nav";
import { simGameProblem, simPlayerProblem, simulateMatch, simulateTimeOff } from "../shared/orsSimulator";
import { RECENT_MATCHES } from "../shared/ors";
import { fmtChange, fmtRating } from "../ui/Ratings";

// /ratings/simulator — make up a match and see how it would move everyone's ORS.
// Nothing is saved: it all runs on the page, with the same code that rates real matches.

const NAMES = ["A", "B", "C", "D"] as const;
type Field = { rating: string; reliability: string };
const START: Field[] = ["4.000", "3.500", "3.800", "3.600"].map((rating) => ({ rating, reliability: "75" }));

const num = (s: string) => (s.trim() ? Number(s) : NaN);
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function OrsSimulatorPage() {
  const [doubles, setDoubles] = useState(true);
  const [fields, setFields] = useState(START);
  const [games, setGames] = useState<[string, string][]>([["11", "3"]]);

  // Which players are on each side: A & B vs C & D, or A vs C.
  const sides = doubles ? [[0, 1], [2, 3]] : [[0], [2]];
  const nameOf = (i: number) => (doubles ? NAMES[i] : i === 0 ? "A" : "B");
  const team = (s: number) => sides[s].map(nameOf).join(" & ");

  const player = (i: number) => ({ rating: num(fields[i].rating), reliability: num(fields[i].reliability) });
  const scores = games.map(([a, b]): [number, number] => [num(a), num(b)]);
  const problem = sides.flat().map((i) => simPlayerProblem(player(i))).find(Boolean) ?? scores.map(simGameProblem).find(Boolean) ?? null;
  const result = problem ? null : simulateMatch([sides[0].map(player), sides[1].map(player)], scores);

  const setField = (i: number, k: keyof Field, v: string) => setFields((fs) => fs.map((f, j) => (j === i ? { ...f, [k]: v } : f)));
  const setScore = (g: number, s: 0 | 1, v: string) => setGames((gs) => gs.map((x, j) => (j === g ? ((s === 0 ? [v, x[1]] : [x[0], v]) as [string, string]) : x)));
  /** Carries the new ratings forward, to play match after match. */
  const keep = () => {
    if (!result) return;
    const order = sides.flat();
    setFields((fs) =>
      fs.map((f, i) => {
        const p = result.players[order.indexOf(i)];
        return p ? { rating: fmtRating(p.after), reliability: String(Math.round(p.reliabilityAfter * 10) / 10) } : f;
      }),
    );
  };
  const reset = () => {
    setFields(START);
    setGames([["11", "3"]]);
  };

  return (
    <div className="ors-page">
      <div className="row wrap ors-page-head">
        <div>
          <h1>ORS simulator</h1>
          <p className="muted">Make up a match and see how it would move everyone. Nothing here is saved or changes a real rating.</p>
        </div>
        <Link to="/ratings" className="btn small">
          Your ORS
        </Link>
      </div>

      <div className="card form sim-form">
        <div className="segmented sim-kind" role="group" aria-label="Type of match">
          {[true, false].map((d) => (
            <button key={String(d)} type="button" className={doubles === d ? "on" : ""} aria-pressed={doubles === d} onClick={() => setDoubles(d)}>
              {d ? "Doubles" : "Singles"}
            </button>
          ))}
        </div>

        <div className="sim-sides">
          {sides.map((ids, s) => (
            <fieldset key={s} className="sim-side">
              <legend>{doubles ? `Team ${team(s)}` : `Player ${team(s)}`}</legend>
              {ids.map((i) => (
                <div key={i} className="field-pair">
                  <label>
                    {nameOf(i)}&apos;s rating
                    <input type="number" inputMode="decimal" step="0.001" min={2} max={8} value={fields[i].rating} onChange={(e) => setField(i, "rating", e.target.value)} />
                  </label>
                  <label>
                    Reliability %
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min={1}
                      max={100}
                      aria-label={`${nameOf(i)}'s reliability, percent`}
                      value={fields[i].reliability}
                      onChange={(e) => setField(i, "reliability", e.target.value)}
                    />
                  </label>
                </div>
              ))}
            </fieldset>
          ))}
        </div>

        <fieldset className="sim-side">
          <legend>Score</legend>
          {games.map((g, i) => (
            <div key={i} className="sim-score">
              <span className="sim-team">{team(0)}</span>
              <input type="number" inputMode="numeric" min={0} max={99} aria-label={`Game ${i + 1}, points for ${team(0)}`} value={g[0]} onChange={(e) => setScore(i, 0, e.target.value)} />
              <span aria-hidden>–</span>
              <input type="number" inputMode="numeric" min={0} max={99} aria-label={`Game ${i + 1}, points for ${team(1)}`} value={g[1]} onChange={(e) => setScore(i, 1, e.target.value)} />
              <span className="sim-team">{team(1)}</span>
            </div>
          ))}
          <div className="row wrap gap sim-actions">
            {games.length < 3 && (
              <button type="button" className="btn small ghost" onClick={() => setGames([...games, ["11", "9"]])}>
                Add a game
              </button>
            )}
            {games.length > 1 && (
              <button type="button" className="btn small ghost" onClick={() => setGames(games.slice(0, -1))}>
                Remove game {games.length}
              </button>
            )}
          </div>
        </fieldset>
      </div>

      <section className="card" aria-labelledby="sim-result">
        <h2 id="sim-result">ORS movement</h2>
        {problem && (
          <p className="note error" role="alert">
            {problem}
          </p>
        )}
        {result && (
          <>
            <p className="small" role="status">
              {team(0)} {doubles ? "were" : "was"} expected to win {pct(result.expectedPoints)} of the points, with a {pct(result.winChance)} chance to win the match. {doubles ? "They" : "A"}{" "}
              {result.won ? "won" : "lost"}, with {pct(result.pointShare)} of the points.
            </p>
            <ul className="sim-results">
              {result.players.map((p, n) => {
                const i = sides.flat()[n];
                return (
                  <li key={i}>
                    <span className="sim-name">Player {nameOf(i)}</span>
                    <span className={`ors-change tabular ${p.change > 0 ? "up" : p.change < 0 ? "down" : ""}`}>{fmtChange(p.change)}</span>
                    <span className="tabular small">
                      {fmtRating(p.before)} → <strong>{fmtRating(p.after)}</strong>
                    </span>
                    <span className="muted small">
                      Reliability {Math.round(num(fields[i].reliability))}% → {Math.round(p.reliabilityAfter)}%
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <div className="row wrap gap sim-actions">
          <button type="button" className="btn primary small" disabled={!result} onClick={keep}>
            Play another from here
          </button>
          <button type="button" className="btn small" onClick={reset}>
            Start over
          </button>
        </div>
        <p className="muted small">
          Everyone here is past placement. A real match can differ by a few thousandths, because a player&apos;s older matches fade as new ones are played (only the last{" "}
          {RECENT_MATCHES} count).
        </p>
      </section>

      <TimeOff />
    </div>
  );
}

const SPELLS = [1, 3, 6, 12, 18, 24, 36];

/** What sitting out does to a rating, at a few lengths of time. */
function TimeOff() {
  const [field, setField] = useState<Field>({ rating: "4.000", reliability: "80" });
  const p = { rating: num(field.rating), reliability: num(field.reliability) };
  const problem = simPlayerProblem(p);
  return (
    <section className="card form sim-form" aria-labelledby="sim-off">
      <h2 id="sim-off">Time off</h2>
      <div className="field-pair sim-off-fields">
        <label>
          Rating
          <input type="number" inputMode="decimal" step="0.001" min={2} max={8} value={field.rating} onChange={(e) => setField({ ...field, rating: e.target.value })} />
        </label>
        <label>
          Reliability %
          <input type="number" inputMode="decimal" step="any" min={1} max={100} value={field.reliability} onChange={(e) => setField({ ...field, reliability: e.target.value })} />
        </label>
      </div>
      {problem ? (
        <p className="note error" role="alert">
          {problem}
        </p>
      ) : (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Rating after time off">
          <table className="reg-table">
            <thead>
              <tr>
                <th>No matches for</th>
                <th>ORS</th>
                <th>Reliability</th>
              </tr>
            </thead>
            <tbody>
              {SPELLS.map((m) => {
                const r = simulateTimeOff(p, m);
                return (
                  <tr key={m}>
                    <td>{m < 12 ? `${m} month${m === 1 ? "" : "s"}` : m % 12 ? `${m} months` : m === 12 ? "1 year" : `${m / 12} years`}</td>
                    <td className="tabular">
                      {fmtRating(r.rating)}
                      {r.rating < p.rating && <span className="muted small"> ({fmtChange(r.rating - p.rating)})</span>}
                    </td>
                    <td className="tabular">{Math.round(r.reliability)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
