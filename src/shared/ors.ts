// Ordinal Rating System (ORS) — a hybrid rating on the familiar 2.000–8.000 scale.
//
// It combines three well-known ideas. It is Ordinal's own system, not DUPR,
// UTR, Glicko or TrueSkill, and not affiliated with any of them.
//
// 1. UTR philosophy: what you did, against whom.
//    - The outcome of a match is how much of the scoreboard you won, not only
//      whether you won: OUTCOME_POINTS of it is your share of the points, the
//      rest is the win itself.
//    - Every match has a weight. Longer matches tell us more (format weight).
//      Matches whose result was a foregone conclusion tell us less
//      (competitiveness weight), unless the underdog beat expectations:
//      surprises always count in full.
//
// 2. Glicko-2 mathematics: how far and how sure.
//    - Each rating has a mean (the rating), an uncertainty ("deviation") and a
//      volatility (how erratic results have been).
//    - Expected outcome = 1 / (1 + e^(−g(φ_opp)·(μ − μ_opp))), where g()
//      discounts opponents whose own rating is uncertain.
//    - After a match, uncertainty shrinks by how informative the match was;
//      the rating moves by uncertainty² × weight × g × (actual − expected).
//    - Volatility is re-estimated once per rating period (a day of play,
//      Glicko-2's Illinois step over all that day's matches): days of
//      surprising results raise it, so the rating adapts faster; results in
//      line with expectations lower it, so the rating settles.
//    - Time away: see 6.
//
// 3. TrueSkill-inspired teams: who gets the credit.
//    - A doubles team is modelled as one player: rating = average of the
//      partners, uncertainty = average of their uncertainties.
//    - The team's change is split between the partners by uncertainty: the
//      partner we know less about takes more of the change (and learns more),
//      while the team's average moves by exactly the team's change.
//
// 4. Placement: a starting rating from several matches, not one.
//    - A new player's first PLACEMENT_MATCHES rated matches (of each kind) are
//      placement matches. They show as NR (not rated) until all are played.
//    - Each placement match gives a performance rating: the rating that would
//      have predicted that exact result against those opponents, allowing for
//      the partner. One match can't place you more than PLACEMENT_RANGE from
//      the side you played, so a single blowout can't run away with it.
//    - After the last one, the starting rating is the average of them all.
//      From then on, every match moves it as above.
//    - While placing, opponents and partners are rated against a stand-in:
//      the self-reported DUPR (or 3.500) at first, then the average so far.
//
// 5. Recent form: only your last RECENT_MATCHES count.
//    - After placement, your rating is worked out again from your latest
//      RECENT_MATCHES matches (of each kind) every time you play. Your newest
//      match counts in full and each older one a little less, down to nothing
//      once RECENT_MATCHES newer ones have been played (recencyWeight).
//    - Fading, rather than cutting off, matters: a match that counted fully one
//      day and not at all the next would make ratings jump for no visible reason.
//    - The placement average fades out the same way.
//    - The people you played keep the ratings they had on the day.
//    - So a new match does two things: it moves you, and your older matches fade
//      a little (MatchExplanation.faded).
//
// 6. Time off: two half-lives.
//    - Reliability halves with every RELIABILITY_HALF_LIFE_DAYS away, starting
//      the day after a match. Less reliable means new matches move you more,
//      which is the same as your old ones counting for less.
//    - The rating itself holds for IDLE_DAYS, then eases down once a month
//      (idleDrop): never more than IDLE_MAX_DROP in all, half of that in the
//      first IDLE_HALF_LIFE_DAYS, half of the rest in the next, and so on.
//    - Both are worked out from the day you last played, whenever a rating is
//      looked at. Playing again starts the clock over.
//
// Everything that went into a change is returned (MatchExplanation) so the
// app can show why a rating moved.

export const ORS_MIN = 2;
export const ORS_MAX = 8;
/** Starting rating for players with nothing else to go on. */
export const DEFAULT_RATING = 3.5;
/** Rating points per Glicko-2 unit: a 0.5 gap gives the stronger side ~73% expected. */
export const SCALE = 0.5;

/** Deviation (uncertainty), in rating points. */
export const DEV_MAX = 1.0; // brand new, no information
export const DEV_SEEDED = 0.5; // started from a self-reported DUPR
export const DEV_MIN = 0.06; // as sure as we get

/** Volatility (Glicko-2 σ, internal units). */
export const VOL_START = 0.06;
const VOL_MIN = 0.03;
const VOL_MAX = 0.2;
/** Glicko-2 τ: how quickly volatility itself can change (top of Glickman's recommended 0.3–1.2). */
const TAU = 1.0;
/** Days without a match for reliability to halve (82% → 58% after 6 months, 41% after a year). */
export const RELIABILITY_HALF_LIFE_DAYS = 365;
/** Days without a match before the rating itself starts to ease down. */
export const IDLE_DAYS = 365;
/** Days between one step down and the next: a month. */
const IDLE_STEP_DAYS = 365 / 12;
/** Days for half of the drop still to come to happen. */
export const IDLE_HALF_LIFE_DAYS = 365;
/** The most a rating can ever lose to one spell of time off. */
export const IDLE_MAX_DROP = 0.5;
/** Each match also counts as this much of a period, so improving players keep moving within a tournament. */
const MATCH_PERIOD = 0.25;

/** UTR-style outcome: this share comes from points won, the rest from the win. */
export const OUTCOME_POINTS = 0.8;
/** Point share is much less spread out than wins: a 0.5 gap ≈ 11–6 in points but a ~73% win chance. */
export const POINT_FACTOR = 0.6;
/** Outcomes built mostly from point share vary far less than a coin flip; this rescales the information a match carries. */
const OUTCOME_SPREAD = 0.3;
/** Points played for a full-weight match (about a best-of-3 to 11). */
export const FULL_WEIGHT_POINTS = 35;
const MIN_FORMAT_WEIGHT = 0.35;
/** Rating gap at which a match's competitiveness weight is halved. */
export const HALF_WEIGHT_GAP = 0.75;

/** Reliability at or above this is no longer provisional. */
export const RELIABLE_AT = 60;
/** How many matches make up a new player's starting rating. */
export const PLACEMENT_MATCHES = 5;
/** Only this many of a player's latest matches (of each kind) count toward their rating. */
export const RECENT_MATCHES = 50;
/** One placement match places you at most this far from the side you played. */
export const PLACEMENT_RANGE = 1.5;
/** Uncertainty once placement is done: enough to count as reliable, still quick to move. */
export const DEV_PLACED = 0.4;

const DAY = 86_400_000;

export type RatingKind = "doubles" | "singles";

export interface RatingState {
  rating: number;
  /** Uncertainty in rating points (±). */
  deviation: number;
  /** Glicko-2 volatility. */
  volatility: number;
  matches: number;
  lastPlayedAt: number | null;
  /** The open rating period (a day of play), for the volatility update. */
  period?: { day: number; deviation: number; info: number; score: number };
  /** Performance ratings from placement matches so far, while still placing. */
  placement?: number[];
  /** The stand-in rating placement started from (DUPR or 3.500), while still placing. */
  placementSeed?: number;
}

/** Still in placement: shows as NR until PLACEMENT_MATCHES have counted. */
export const isPlacing = (r: Pick<RatingState, "matches">) => r.matches < PLACEMENT_MATCHES;

/**
 * The side rating that would have made `actual` the expected outcome against
 * `oppRating`, within PLACEMENT_RANGE of it.
 */
export function performanceRating(actual: number, oppRating: number, oppDeviation: number): number {
  let lo = oppRating - PLACEMENT_RANGE;
  let hi = oppRating + PLACEMENT_RANGE;
  if (expectedShare(lo, oppRating, oppDeviation) >= actual) return lo;
  if (expectedShare(hi, oppRating, oppDeviation) <= actual) return hi;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (expectedShare(mid, oppRating, oppDeviation) < actual) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function newRating(seed?: number | null): RatingState {
  return seed != null && Number.isFinite(seed)
    ? { rating: clampRating(seed), deviation: DEV_SEEDED, volatility: VOL_START, matches: 0, lastPlayedAt: null }
    : { rating: DEFAULT_RATING, deviation: DEV_MAX, volatility: VOL_START, matches: 0, lastPlayedAt: null };
}

export const clampRating = (r: number) => Math.min(ORS_MAX, Math.max(ORS_MIN, r));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const round3 = (r: number) => Math.round(r * 1000) / 1000;
const round4 = (r: number) => Math.round(r * 10000) / 10000;

// Glicko-2 units: μ = (rating − 3.5) / SCALE, φ = deviation / SCALE.
const toMu = (r: number) => (r - DEFAULT_RATING) / SCALE;
const toPhi = (d: number) => d / SCALE;
const PHI_MAX = toPhi(DEV_MAX);
const PHI_MIN = toPhi(DEV_MIN);

/** Glicko-2 g(φ): how much to trust a result against an opponent of uncertainty φ. */
const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));

const logistic = (x: number) => 1 / (1 + Math.exp(-x));

/** What we expect side A to do: share of points, chance of winning, and the combined outcome (0–1). */
export function expectation(ratingA: number, ratingB: number, opponentDeviation = 0) {
  const x = g(toPhi(opponentDeviation)) * (toMu(ratingA) - toMu(ratingB));
  const points = logistic(POINT_FACTOR * x);
  const win = logistic(x);
  const combined = OUTCOME_POINTS * points + (1 - OUTCOME_POINTS) * win;
  // d(combined)/dμ, for the Glicko-2 update.
  const slope = g(toPhi(opponentDeviation)) * (OUTCOME_POINTS * POINT_FACTOR * points * (1 - points) + (1 - OUTCOME_POINTS) * win * (1 - win));
  return { points, win, combined, slope };
}

/** Expected outcome (0–1) for side A, on the same scale as `outcome`. */
export function expectedShare(ratingA: number, ratingB: number, opponentDeviation = 0): number {
  return expectation(ratingA, ratingB, opponentDeviation).combined;
}

/** UTR-style outcome for side A: mostly share of points, partly the win. */
export function outcome(pointsA: number, pointsB: number, aWon: boolean): number {
  const share = pointsA + pointsB > 0 ? pointsA / (pointsA + pointsB) : 0.5;
  return OUTCOME_POINTS * share + (1 - OUTCOME_POINTS) * (aWon ? 1 : 0);
}

/** Longer matches tell us more. */
export function formatWeight(pointsPlayed: number): number {
  return clamp(pointsPlayed / FULL_WEIGHT_POINTS, MIN_FORMAT_WEIGHT, 1);
}

/** Lopsided matchups tell us less, unless the underdog outperformed. */
export function competitivenessWeight(gap: number, underdogOutperformed: boolean): number {
  if (underdogOutperformed) return 1;
  return 1 / (1 + Math.pow(Math.abs(gap) / HALF_WEIGHT_GAP, 4));
}

/** Uncertainty after `days` without playing: reliability halves every RELIABILITY_HALF_LIFE_DAYS. */
export function ageDeviation(deviation: number, days: number): number {
  if (days <= 0) return deviation;
  return DEV_MAX - (DEV_MAX - Math.min(deviation, DEV_MAX)) * Math.pow(0.5, days / RELIABILITY_HALF_LIFE_DAYS);
}

/** How far a rating has eased down after `days` without playing: nothing for a year, then a little more each month. */
export function idleDrop(days: number): number {
  if (days < IDLE_DAYS) return 0;
  const months = Math.floor((days - IDLE_DAYS) / IDLE_STEP_DAYS + 1e-9) + 1;
  return round3(IDLE_MAX_DROP * (1 - Math.pow(0.5, (months * IDLE_STEP_DAYS) / IDLE_HALF_LIFE_DAYS)));
}

/** 1–100: how much to trust a rating (100 = as sure as we get). */
export function reliability(deviation: number): number {
  const t = 1 - (clamp(deviation, DEV_MIN, DEV_MAX) - DEV_MIN) / (DEV_MAX - DEV_MIN);
  return Math.max(1, Math.min(100, Math.round(t * 100)));
}

/** A rating as it stands `now`, after any time off. (While placing there's no rating to ease down yet.) */
export function current(r: RatingState, now: number): RatingState {
  if (r.lastPlayedAt == null) return r;
  const days = (now - r.lastPlayedAt) / DAY;
  return { ...r, rating: isPlacing(r) ? r.rating : Math.max(Math.min(r.rating, ORS_MIN), round3(r.rating - idleDrop(days))), deviation: ageDeviation(r.deviation, days) };
}

/** Ends the open rating period: Glicko-2 volatility update over that day's matches. */
export function closePeriod(r: RatingState): RatingState {
  const p = r.period;
  if (!p) return r;
  const next = { ...r };
  delete next.period;
  if (p.info <= 1e-9) return next;
  const v = 1 / p.info;
  next.volatility = newVolatility(toPhi(p.deviation), r.volatility, v * p.score, v);
  return next;
}

/** Glicko-2 step 5: new volatility (Illinois algorithm). */
function newVolatility(phi: number, sigma: number, delta: number, v: number): number {
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    const d = phi * phi + v + ex;
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * d * d) - (x - a) / (TAU * TAU);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0 && k < 50) k++;
    B = a - k * TAU;
  }
  let fA = f(A);
  let fB = f(B);
  for (let i = 0; i < 60 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else fA /= 2;
    B = C;
    fB = fC;
  }
  return clamp(Math.exp(A / 2), VOL_MIN, VOL_MAX);
}

export interface MatchInput {
  /** Player keys on each side (1 for singles, 2 for doubles). */
  sideA: string[];
  sideB: string[];
  /** Game scores, A's points first. */
  games: [number, number][];
  at: number;
}

/** Everything that went into one player's change, for showing "why". */
export interface MatchExplanation {
  /** Team (or player) ratings going in: yours, theirs. */
  mySide: number;
  theirSide: number;
  /** Expected and actual outcome (0–1), UTR-style. */
  expected: number;
  actual: number;
  /** The two parts of `expected`: share of points, and chance of winning. */
  expectedPoints: number;
  winChance: number;
  /** Share of the points you won (0–1). */
  pointShare: number;
  /** Match weight and its parts. */
  weight: number;
  formatWeight: number;
  competitivenessWeight: number;
  /** Your share of your team's change (1 = even split; >1 = you took more because we're less sure of you). */
  teamShare: number;
  /** Uncertainty (rating points) before (after time away) and after. */
  deviationBefore: number;
  deviationAfter: number;
  /** Glicko-2 volatility going in (updated at the end of each day of play). */
  volatility: number;
  /** Placement matches: which one this was, and the rating it showed. */
  placement?: { match: number; of: number; performance: number };
  /** How far the rating had eased down from time off before this match (already taken off the rating going in). */
  eased?: number;
  /** The part of the change that came from the player's older matches fading, not from this match. */
  faded?: number;
}

export interface PlayerChange {
  key: string;
  before: number;
  after: number;
  change: number;
  why: MatchExplanation;
}

export interface MatchOutcome {
  counted: boolean;
  /** Why it didn't count. */
  reason?: "no_points";
  sideRating: [number, number];
  expectedA: number;
  actualA: number;
  weight: number;
  changes: PlayerChange[];
}

/**
 * Rates one match. `get` returns each player's current state (creating it if
 * needed); the returned changes are already applied through `set`. With `replay`,
 * just that player is rated, with the match counting for less by `recency` (0–1).
 */
export function rateMatch(m: MatchInput, get: (key: string) => RatingState, set: (key: string, r: RatingState) => void, replay?: { only: string; recency: number }): MatchOutcome {
  // Time away lowers reliability, and after a year the rating.
  const today = Math.floor(m.at / DAY);
  const aged = (key: string): RatingState => {
    let r = get(key);
    if (r.period && r.period.day !== today) r = closePeriod(r);
    r = current(r, m.at);
    return r.period ? r : { ...r, period: { day: today, deviation: r.deviation, info: 0, score: 0 } };
  };
  const sides = [m.sideA.map(aged), m.sideB.map(aged)] as const;
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  // TrueSkill-style team: one combined player.
  const team = sides.map((ps) => ({ rating: mean(ps.map((p) => p.rating)), deviation: Math.sqrt(mean(ps.map((p) => p.deviation ** 2))) }));

  const pa = m.games.reduce((s, x) => s + x[0], 0);
  const pb = m.games.reduce((s, x) => s + x[1], 0);
  const expectedA = expectedShare(team[0].rating, team[1].rating, team[1].deviation);
  const sideRating: [number, number] = [round3(team[0].rating), round3(team[1].rating)];
  if (pa + pb === 0) return { counted: false, reason: "no_points", sideRating, expectedA, actualA: 0.5, weight: 0, changes: [] };

  const gamesA = m.games.filter((x) => x[0] > x[1]).length;
  const gamesB = m.games.filter((x) => x[1] > x[0]).length;
  const aWon = gamesA !== gamesB ? gamesA > gamesB : pa > pb;
  const actualA = outcome(pa, pb, aWon);

  // UTR-style match weight.
  const gap = team[0].rating - team[1].rating;
  const underdogOutperformed = (gap < 0 && actualA > expectedA) || (gap > 0 && actualA < expectedA);
  const wf = formatWeight(pa + pb);
  const wc = competitivenessWeight(gap, underdogOutperformed);
  const w = wf * wc * (replay?.recency ?? 1);

  const changes: PlayerChange[] = [];
  for (const side of [0, 1] as const) {
    const keys = side === 0 ? m.sideA : m.sideB;
    if (replay && !keys.includes(replay.only)) continue;
    const players = sides[side];
    const opp = team[1 - side];
    const me = team[side];
    const ex = expectation(me.rating, opp.rating, opp.deviation);
    const E = ex.combined;
    const s = side === 0 ? actualA : 1 - actualA;

    // Glicko-2 steps 3–4 for the team, generalised to a graded outcome:
    // information = w·slope²/variance, score = w·slope/variance·(s − E).
    const variance = OUTCOME_SPREAD * E * (1 - E);
    const info = (w * ex.slope * ex.slope) / variance;
    const score = ((w * ex.slope) / variance) * (s - E);

    // Each player: pre-match uncertainty φ* (a sliver of a period per match).
    const prepared = players.map((p) => {
      const phi = toPhi(p.deviation);
      const phiStar = Math.min(PHI_MAX, Math.sqrt(phi * phi + p.volatility * p.volatility * MATCH_PERIOD));
      return { p, phiStar };
    });

    // Team update (Glicko-2 steps 6–7 on the combined player).
    const teamPhiStar2 = mean(prepared.map((x) => x.phiStar ** 2));
    const teamPhiNew2 = 1 / (1 / teamPhiStar2 + info);
    const teamMuChange = teamPhiNew2 * score;
    const shrink = teamPhiNew2 / teamPhiStar2; // < 1

    // Placement: the side rating this result showed, for players still placing.
    // (Against the opponents' best estimate as it stands: their own uncertainty would only stretch it.)
    const sidePerformance = players.some(isPlacing) ? performanceRating(s, opp.rating, 0) : 0;

    prepared.forEach(({ p, phiStar }, i) => {
      if (replay && keys[i] !== replay.only) return;
      const eased = round3(get(keys[i]).rating - p.rating);
      const why = {
        mySide: sideRating[side],
        theirSide: sideRating[1 - side],
        expected: round4(E),
        expectedPoints: round4(ex.points),
        winChance: round4(ex.win),
        actual: round4(s),
        pointShare: round4(side === 0 ? pa / (pa + pb) : pb / (pa + pb)),
        weight: round3(w),
        formatWeight: round3(wf),
        competitivenessWeight: round3(wc),
        teamShare: 1,
        deviationBefore: round4(p.deviation),
        volatility: round4(p.volatility),
        ...(eased > 0 ? { eased } : {}),
      };
      if (isPlacing(p)) {
        // Your part of the side's showing. As with any team change, the partner we know
        // less about takes more of the surprise: with an established partner it's all
        // yours (2 × side − partner); with a partner who is also new, it's shared evenly.
        // Each placement match is read from your stand-in (DUPR or 3.500), not the average
        // so far, so one early blowout doesn't color the rest.
        const share = (phiStar * phiStar) / teamPhiStar2;
        const standIn = p.placementSeed ?? p.rating;
        const sideWithStandIn = (players.reduce((sum, x) => sum + x.rating, 0) - p.rating + standIn) / players.length;
        const performance = round3(clampRating(standIn + (sidePerformance - sideWithStandIn) * share));
        const placement = [...(p.placement ?? []), performance];
        const done = placement.length >= PLACEMENT_MATCHES;
        const after = round3(placement.reduce((sum, x) => sum + x, 0) / placement.length);
        const next: RatingState = {
          rating: after,
          deviation: done ? DEV_PLACED : p.deviation,
          volatility: p.volatility,
          matches: p.matches + 1,
          lastPlayedAt: m.at,
          period: p.period,
          ...(done ? {} : { placement, placementSeed: standIn }),
        };
        set(keys[i], next);
        changes.push({
          key: keys[i],
          before: round3(p.rating),
          after,
          change: round3(after - p.rating),
          why: { ...why, deviationAfter: next.deviation, placement: { match: placement.length, of: PLACEMENT_MATCHES, performance } },
        });
        return;
      }
      // TrueSkill-style credit: the less certain partner takes more of the change.
      const share = (phiStar * phiStar) / teamPhiStar2;
      const after = round3(clampRating(p.rating + SCALE * teamMuChange * share));
      const phiNew = clamp(phiStar * Math.sqrt(Math.pow(shrink, share)), PHI_MIN, PHI_MAX);
      const period = p.period!;
      const next: RatingState = {
        rating: after,
        deviation: round4(phiNew * SCALE),
        volatility: p.volatility,
        matches: p.matches + 1,
        lastPlayedAt: m.at,
        // This match's evidence about the player (scaled to their share), for the end-of-day volatility update.
        period: { ...period, info: period.info + info * share, score: period.score + score * share },
      };
      set(keys[i], next);
      changes.push({
        key: keys[i],
        before: round3(p.rating),
        after,
        change: round3(after - p.rating),
        why: { ...why, teamShare: round3(share), deviationAfter: next.deviation },
      });
    });
  }
  return { counted: true, sideRating, expectedA, actualA, weight: w, changes };
}

/** How much a match still counts once `newer` more have been played: all of it at first, nothing after RECENT_MATCHES. */
export const recencyWeight = (newer: number) => Math.max(0, 1 - newer / RECENT_MATCHES);

/** A counted match, with everyone in it as they were rated going in. */
interface PlayedMatch {
  m: MatchInput;
  going: Map<string, RatingState>;
  /** The level each player showed: what they'd have to be rated for this exact result to be expected. */
  shown: Map<string, number>;
}

/**
 * Everyone's ratings of one kind, fed matches oldest first. Each rating rests
 * on that player's last RECENT_MATCHES counted matches and nothing older.
 */
export class RatingBook {
  private states = new Map<string, RatingState>();
  /** Each player's latest matches since placement, oldest first. */
  private recent = new Map<string, PlayedMatch[]>();
  /** The average placement gave each player. */
  private placed = new Map<string, { rating: number; at: number }>();
  /** `seedOf`: a player's self-reported DUPR, if any. */
  constructor(private seedOf: (key: string) => number | null | undefined = () => null) {}

  get(key: string): RatingState {
    let r = this.states.get(key);
    if (!r) this.states.set(key, (r = newRating(this.seedOf(key))));
    return r;
  }

  /** Every player's rating, with their last day of play closed. */
  *final(): Generator<[string, RatingState]> {
    for (const [k, r] of this.states) yield [k, closePeriod(r)];
  }

  rate(m: MatchInput): MatchOutcome {
    const going = new Map<string, RatingState>();
    for (const k of [...m.sideA, ...m.sideB]) {
      const r = this.get(k);
      const open = r.period && r.period.day !== Math.floor(m.at / DAY) ? closePeriod(r) : r;
      const { rating, deviation, volatility, matches } = current(open, m.at);
      // Already aged to match day, so replaying it later doesn't age it again.
      going.set(k, { rating, deviation, volatility, matches, lastPlayedAt: null });
    }
    const out = rateMatch(m, (k) => this.get(k), (k, r) => void this.states.set(k, r));
    if (!out.counted) return out;
    const shown = new Map<string, number>();
    for (const [side, keys] of [m.sideA, m.sideB].entries()) {
      const level = performanceRating(side === 0 ? out.actualA : 1 - out.actualA, out.sideRating[1 - side], 0);
      for (const k of keys) shown.set(k, clampRating(keys.length * level - keys.reduce((sum, o) => sum + (o === k ? 0 : going.get(o)!.rating), 0)));
    }
    const played: PlayedMatch = { m, going, shown };
    for (const c of out.changes) {
      const now = this.states.get(c.key)!;
      if (c.why.placement) {
        if (!isPlacing(now)) this.placed.set(c.key, { rating: now.rating, at: m.at });
        continue;
      }
      let list = this.recent.get(c.key);
      if (!list) this.recent.set(c.key, (list = []));
      list.push(played);
      if (list.length > RECENT_MATCHES) list.shift();
      const next = { ...this.workOut(c.key, list, now.matches), matches: now.matches }; // `matches` stays the number ever played
      this.states.set(c.key, next);
      c.why.faded = round3(next.rating - c.after);
      c.why.deviationAfter = next.deviation;
      c.after = next.rating;
      c.change = round3(c.after - c.before);
    }
    return out;
  }

  /** A player's rating from just these matches, against everyone as they were rated then. */
  private workOut(key: string, list: PlayedMatch[], ever: number): RatingState {
    // Start from the placement average, held as firmly as placement leaves it. It fades to
    // nothing, and the level these matches show on average, held very loosely, takes over.
    const average = list.reduce((sum, x) => sum + x.shown.get(key)!, 0) / list.length;
    const left = Math.max(0, (RECENT_MATCHES + 1 - ever) / (RECENT_MATCHES + 1 - PLACEMENT_MATCHES));
    const firm = left / DEV_PLACED ** 2;
    const loose = (1 - left) / DEV_MAX ** 2;
    const placed = this.placed.get(key)!;
    let mine: RatingState = {
      rating: (average * loose + placed.rating * firm) / (loose + firm),
      deviation: 1 / Math.sqrt(loose + firm),
      volatility: VOL_START,
      matches: PLACEMENT_MATCHES,
      lastPlayedAt: left > 0 ? placed.at : null, // time off right after placement counts too
    };
    for (const [i, { m, going }] of list.entries())
      rateMatch(m, (k) => (k === key ? mine : going.get(k)!), (_, r) => void (mine = r), { only: key, recency: recencyWeight(list.length - 1 - i) });
    return mine;
  }
}
