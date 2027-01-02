import { useEffect, type ReactNode } from "react";
import { Link } from "../nav";
import {
  DEFAULT_RATING,
  expectation,
  FULL_WEIGHT_POINTS,
  HALF_WEIGHT_GAP,
  IDLE_MAX_DROP,
  ORS_MAX,
  ORS_MIN,
  outcome,
  OUTCOME_POINTS,
  performanceRating,
  PLACEMENT_MATCHES,
  PLACEMENT_RANGE,
  POINT_FACTOR,
  RECENT_MATCHES,
  recencyWeight,
  RELIABLE_AT,
  SCALE,
} from "../shared/ors";
import { simulateMatch, simulateTimeOff } from "../shared/orsSimulator";
import { tierRange, TIERS } from "../shared/tiers";
import { jumpTo, onJumpClick } from "../ui/jump";
import { ProfilePicture } from "../ui/OrsBorder";
import { fmtChange, fmtRating } from "../ui/Ratings";
import "../about-ors.css";

// /ors: the full story of the Ordinal Rating System, open to everyone.
// Every example number is worked out by the code that rates real matches, so
// the page can't drift from how ratings really move.

const pct = (x: number) => `${Math.round(x * 100)}%`;
const WIN_SHARE = 1 - OUTCOME_POINTS;

// Placement: five made-up singles matches by a new player with no DUPR.
const PLACEMENT = (
  [
    [11, 7, 3.5],
    [6, 11, 3.8],
    [11, 9, 3.6],
    [11, 4, 3.2],
    [8, 11, 3.9],
  ] as const
).map(([us, them, opponent]) => ({ us, them, opponent, level: performanceRating(outcome(us, them, us > them), opponent, 0) }));
const PLACED = PLACEMENT.reduce((sum, m) => sum + m.level, 0) / PLACEMENT.length;

const pair = (rating: number, reliability: number) => [
  { rating, reliability },
  { rating, reliability },
];
/** What one game does to the first player on side one. */
const move = (us: { rating: number; reliability: number }[], them: number, game: [number, number]) => simulateMatch([us, pair(them, 75)], [game]).players.map((p) => p.change);

const GAPS = [0, 0.25, 0.5, 1].map((gap) => ({ gap, ...expectation(DEFAULT_RATING + gap, DEFAULT_RATING) }));
const SCORES = ([[11, 8], [9, 11], [4, 11], [1, 11]] as [number, number][]).map((g) => ({
  label: `${g[0] > g[1] ? "Win" : "Lose"} ${g[0]}–${g[1]}`,
  change: move(pair(3.5, 75), 4, g)[0],
}));
const SURENESS = [30, 60, 90].map((r) => ({ label: `${r}% reliable`, change: move(pair(3.5, r), 3.5, [11, 5])[0] }));
const PARTNERS = move([{ rating: 3.5, reliability: 90 }, { rating: 3.5, reliability: 50 }], 3.5, [11, 5]);
const AWAY = [0, 6, 11, 18, 24, 36].map((months) => ({ months, ...simulateTimeOff({ rating: 4, reliability: 80 }, months) }));

const SECTIONS: [string, string][] = [
  ["start", "Your starting rating"],
  ["match", "What moves it"],
  ["weight", "Which matches count more"],
  ["teams", "Playing with a partner"],
  ["reliability", "Reliability"],
  ["recent", "Recent play"],
  ["away", "Time off"],
  ["borders", "Borders"],
  ["counts", "What counts, and when"],
  ["privacy", "Who can see it"],
  ["math", "The math"],
];

/** One topic: the words, and a worked example beside them. */
function Topic({ id, title, children, figure }: { id: string; title: string; children: ReactNode; figure?: ReactNode }) {
  return (
    <section id={id} className={`about-ors-topic${figure ? "" : " no-figure"}`} aria-labelledby={`${id}-title`}>
      <div className="about-ors-words">
        <h2 id={`${id}-title`}>{title}</h2>
        {children}
      </div>
      {figure}
    </section>
  );
}

function Example({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <figure className="about-ors-example">
      <figcaption>{title}</figcaption>
      {children}
      {note && <p className="small muted">{note}</p>}
    </figure>
  );
}

/** Rating changes as bars from a middle line: right is up, left is down. The number says it too. */
function Changes({ rows }: { rows: { label: string; change: number }[] }) {
  const most = Math.max(...rows.map((r) => Math.abs(r.change)));
  const down = rows.some((r) => r.change < 0);
  return (
    <ul className={`about-ors-changes${down ? " both-ways" : ""}`}>
      {rows.map((r) => (
        <li key={r.label}>
          <span>{r.label}</span>
          <span className="about-ors-bar" aria-hidden="true">
            <span className={r.change < 0 ? "down" : "up"} style={{ width: `${Math.max(1, (Math.abs(r.change) / most) * (down ? 50 : 100))}%` }} />
          </span>
          <strong className="tabular">{fmtChange(r.change)}</strong>
        </li>
      ))}
    </ul>
  );
}

export function AboutOrsPage() {
  // A shared link to one topic (/ors#away): this page loads after the address does, so jump here.
  useEffect(() => {
    if (location.hash) jumpTo(decodeURIComponent(location.hash.slice(1)));
  }, []);
  return (
    <article className="about-ors">
      <header className="about-ors-head">
        <p className="lp-eyebrow">Ordinal Rating System (ORS)</p>
        <h1>How your ORS works</h1>
        <p>
          ORS is Ordinal&apos;s own pickleball rating. It runs from {ORS_MIN} to {ORS_MAX}, and you get one for doubles and one for singles. It looks at the scores you post, who you
          played, and how sure it is about you.
        </p>
        <p className="muted">
          It&apos;s an estimate, not an official rating. It isn&apos;t connected to DUPR or any other rating company. It never uses your age, gender or location.
        </p>
      </header>

      <nav className="about-ors-toc" aria-label="On this page">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="btn small" onClick={onJumpClick}>
            {label}
          </a>
        ))}
      </nav>

      <Topic
        id="start"
        title="Your starting rating"
        figure={
          <Example title="Example: a new singles player" note={`Each level is the rating that would make that exact score the expected one.`}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Score</th>
                  <th scope="col">Opponent</th>
                  <th scope="col">Level shown</th>
                </tr>
              </thead>
              <tbody>
                {PLACEMENT.map((m, i) => (
                  <tr key={i}>
                    <td>
                      {m.us}–{m.them}
                    </td>
                    <td>{fmtRating(m.opponent)}</td>
                    <td>{fmtRating(m.level)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2}>
                    Starting ORS (the average)
                  </th>
                  <td>{fmtRating(PLACED)}</td>
                </tr>
              </tfoot>
            </table>
          </Example>
        }
      >
        <p>
          Your first {PLACEMENT_MATCHES} rated matches are placement matches. Until you finish them, your rating shows as NR, for &ldquo;not rated.&rdquo;
        </p>
        <p>
          Each one shows the level you played at, based on the score, your opponents and your partner. Your starting ORS is the average of all {PLACEMENT_MATCHES}.
        </p>
        <p>
          One match can only place you up to {PLACEMENT_RANGE} away from the side you played. That way, a single blowout can&apos;t run away with your rating.
        </p>
      </Topic>

      <Topic
        id="match"
        title="What moves it"
        figure={
          <div className="about-ors-figures">
            <Example title="What we expect from the stronger team">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Rated higher by</th>
                    <th scope="col">Share of points</th>
                    <th scope="col">Chance to win</th>
                  </tr>
                </thead>
                <tbody>
                  {GAPS.map((g) => (
                    <tr key={g.gap}>
                      <td>{g.gap === 0 ? "Even" : g.gap}</td>
                      <td>{pct(g.points)}</td>
                      <td>{pct(g.win)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Example>
            <Example title="A 3.5 team plays a 4.0 team" note="Each player's change after one game to 11, with everyone 75% reliable.">
              <Changes rows={SCORES} />
            </Example>
          </div>
        }
      >
        <p>Before each match, ORS predicts your share of the points and your chance to win. Then it compares that to what happened.</p>
        <ul>
          <li>
            <strong>Do better than expected</strong> and you go up.
          </li>
          <li>
            <strong>Do worse than expected</strong> and you go down.
          </li>
          <li>
            <strong>Do about what we expected</strong> and you barely move.
          </li>
        </ul>
        <p>
          Your result is {pct(OUTCOME_POINTS)} your share of the points and {pct(WIN_SHARE)} the win itself. So every point matters, even when the match looks decided. A close loss to a
          stronger team can raise your rating, and a narrow win over a much weaker team can lower it.
        </p>
      </Topic>

      <Topic id="weight" title="Which matches count more">
        <ul className="about-ors-facts">
          <li>
            <strong>Longer matches</strong>
            <p>More points tell us more. A match counts in full at {FULL_WEIGHT_POINTS} points played, about a best of three. One short game counts for less.</p>
          </li>
          <li>
            <strong>Even matchups</strong>
            <p>When one side is rated {HALF_WEIGHT_GAP} higher, the match counts half as much. The bigger the gap, the less it counts.</p>
          </li>
          <li>
            <strong>Surprises</strong>
            <p>If the lower-rated side does better than expected, a big rating gap doesn&apos;t shrink the match.</p>
          </li>
        </ul>
      </Topic>

      <Topic
        id="teams"
        title="Playing with a partner"
        figure={
          <Example title="Two 3.5 partners win 11–5" note="Against another 3.5 team. Same win, but we know less about the second partner.">
            <Changes
              rows={[
                { label: "90% reliable", change: PARTNERS[0] },
                { label: "50% reliable", change: PARTNERS[1] },
              ]}
            />
          </Example>
        }
      >
        <p>In doubles, a team&apos;s rating is the average of its two players.</p>
        <p>
          Partners don&apos;t always move by the same amount. If we&apos;re less sure about one of you, that player takes more of the change. An established player&apos;s rating stays
          steadier next to someone new.
        </p>
      </Topic>

      <Topic
        id="reliability"
        title="Reliability"
        figure={
          <Example title="The same 11–5 win" note="An even matchup, 3.5 against 3.5. The less sure we are, the bigger the move.">
            <Changes rows={SURENESS} />
          </Example>
        }
      >
        <p>Reliability is how sure we are of your rating, from 1% to 100%. It grows as you play and drops while you&apos;re away.</p>
        <p>
          It sets the size of each move. New players find their level fast, and regular players stay steady. Under {RELIABLE_AT}%, a rating is marked provisional.
        </p>
        <p>If your results keep surprising us, ORS lets your rating move faster until it catches up.</p>
      </Topic>

      <Topic
        id="recent"
        title="Recent play"
        figure={
          <Example title={`How much each of your last ${RECENT_MATCHES} matches counts`}>
            <svg className="about-ors-fade" viewBox={`0 0 ${RECENT_MATCHES * 10} 130`} role="img" aria-label={`The newest match counts in full, the one 25 matches ago counts half, and the oldest counts almost nothing`}>
              {Array.from({ length: RECENT_MATCHES }, (_, i) => {
                const h = recencyWeight(i) * 126;
                return <rect key={i} x={i * 10 + 1.5} y={130 - h} width="7" height={h} rx="2" className={i === 0 ? "newest" : undefined} />;
              })}
            </svg>
            <div className="about-ors-ends small muted" aria-hidden="true">
              <span>Newest</span>
              <span>{RECENT_MATCHES} matches ago</span>
            </div>
          </Example>
        }
      >
        <p>Only your last {RECENT_MATCHES} matches count, so your rating shows how you play now.</p>
        <p>
          Your newest match counts the most. Each older one counts a little less every time you play, until it drops out. Matches fade instead of vanishing, so your rating doesn&apos;t
          jump for no clear reason.
        </p>
        <p>Doubles and singles each keep their own last {RECENT_MATCHES}.</p>
      </Topic>

      <Topic
        id="away"
        title="Time off"
        figure={
          <Example title="A 4.0 player who stops playing" note="Starting at 80% reliable.">
            <table>
              <thead>
                <tr>
                  <th scope="col">Time away</th>
                  <th scope="col">ORS</th>
                  <th scope="col">Reliability</th>
                </tr>
              </thead>
              <tbody>
                {AWAY.map((a) => (
                  <tr key={a.months}>
                    <td>{a.months === 0 ? "None" : `${a.months} months`}</td>
                    <td>{fmtRating(a.rating)}</td>
                    <td>{Math.round(a.reliability)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Example>
        }
      >
        <p>Take a break without worry. Your rating holds for a full year.</p>
        <p>After that it eases down once a month, by a little less each time, and never by more than {IDLE_MAX_DROP} in all. Playing again stops it.</p>
        <p>Reliability drops from day one and halves with each year away. So when you come back, your new matches move you more and you find your level sooner.</p>
      </Topic>

      <Topic id="borders" title="Borders">
        <p>Your profile picture wears a border that matches your best current ORS, doubles or singles. There are {TIERS.length}. It follows your rating, so it can go up or down.</p>
        <ol className="border-ladder">
          {TIERS.map((t) => (
            <li key={t.level}>
              <ProfilePicture name="Your Name" tier={t} size="md" />
              <strong>{t.name}</strong>
              <span className="muted small">{tierRange(t)}</span>
            </li>
          ))}
        </ol>
      </Topic>

      <Topic id="counts" title="What counts, and when">
        <ul className="about-ors-facts">
          <li>
            <strong>Tournaments and leagues</strong>
            <p>Both count, unless the director turned ORS off for that event.</p>
          </li>
          <li>
            <strong>Final scores only</strong>
            <p>Your rating moves once a score is confirmed, usually within a few seconds. A score still waiting to be confirmed doesn&apos;t count yet.</p>
          </li>
          <li>
            <strong>Fixed scores</strong>
            <p>If a score is corrected later, that match and every one after it are rated again.</p>
          </li>
        </ul>
      </Topic>

      <Topic id="privacy" title="Who can see it">
        <p>Your current rating shows with your name, so directors can seed fairly and players know who they&apos;re up against.</p>
        <p>
          Your ORS page, with the graph and the reason for each move, is only for you. If you make your profile private, other people still see your current rating but not your match
          history or rating changes there.
        </p>
      </Topic>

      <Topic
        id="math"
        title="The math"
        figure={
          <Example title="One match, step by step">
            <dl className="about-ors-math">
              <dt>Rating gap</dt>
              <dd>
                x = g × (you − them) ÷ {SCALE}
              </dd>
              <dt>Expected share of points</dt>
              <dd>
                1 ÷ (1 + e<sup>−{POINT_FACTOR}x</sup>)
              </dd>
              <dt>Chance to win</dt>
              <dd>
                1 ÷ (1 + e<sup>−x</sup>)
              </dd>
              <dt>Result, expected and real</dt>
              <dd>
                {OUTCOME_POINTS} × points + {WIN_SHARE.toFixed(1)} × win
              </dd>
              <dt>Your move grows with</dt>
              <dd>
                uncertainty<sup>2</sup> × match weight × (real − expected)
              </dd>
            </dl>
          </Example>
        }
      >
        <p>For the curious, here is the core of it. In doubles, &ldquo;you&rdquo; and &ldquo;them&rdquo; are team averages.</p>
        <p>
          <strong>g</strong> is a number up to 1. It gets smaller when we&apos;re less sure of your opponents, so a result against an unknown team tells us less. <strong>Uncertainty</strong>{" "}
          is the flip side of reliability.
        </p>
        <p>
          The way ORS tracks uncertainty and surprises builds on Glicko-2, a rating method published by Mark Glickman. ORS is Ordinal&apos;s own system and isn&apos;t affiliated with it.
        </p>
      </Topic>

      <section className="about-ors-end" aria-labelledby="about-ors-end">
        <h2 id="about-ors-end">See it move</h2>
        <p>Make up a match in the simulator and watch what it does to all four ratings. Nothing you try there is saved.</p>
        <div className="row wrap gap">
          <Link to="/ratings/simulator" className="btn primary">
            Try the ORS simulator
          </Link>
          <Link to="/find?type=tournaments" className="btn">
            Find a tournament
          </Link>
        </div>
      </section>
    </article>
  );
}
