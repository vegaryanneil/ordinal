import type { LeagueGame, LeagueNight } from "./league";
import { expectation, newRating, rateMatch, type RatingState } from "./ors";

// Who gets first choice in a league game: to serve or to receive.
//
// - Round 1 of the league's first session: a random draw, since there are no
//   scores to go on.
// - After that: the side more likely to win. That comes from this league's own
//   confirmed scores, run through Ordinal's rating math with everyone starting
//   level. It doesn't use or reveal anyone's ORS, so it works the same in
//   leagues that don't count toward ORS.
// - Dead even: the draw decides.
//
// Worked out each time the league is read, never stored. A player's own games
// are the only thing that moves their number, so a pick doesn't change while
// the game is being played.

const DAY = 86_400_000;
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/** Chance (0–1) that side `a` beats side `b`. */
export function winChance(a: string[], b: string[], form: Map<string, RatingState>): number {
  const side = (ids: string[]) => {
    const ps = ids.map((p) => form.get(p) ?? newRating());
    return { rating: mean(ps.map((p) => p.rating)), deviation: Math.sqrt(mean(ps.map((p) => p.deviation ** 2))) };
  };
  const [x, y] = [side(a), side(b)];
  return expectation(x.rating, y.rating, y.deviation).win;
}

/**
 * Fills in `first` on every game still to be scored in a session that's on now.
 * `draw` is a coin flip that always lands the same way for the same text.
 */
export function withFirstChoice(nights: LeagueNight[], draw: (seed: string) => boolean): LeagueNight[] {
  const form = new Map<string, RatingState>();
  const started = nights.filter((n) => n.status !== "planned" && n.rounds.length).sort((x, y) => x.week - y.week);
  const out = new Map<number, LeagueNight>();
  for (const n of started) {
    const opening = n === started[0];
    const rounds = n.rounds.map((r, ri) => {
      const games = r.games.map((g): LeagueGame => {
        if (n.status !== "live" || g.score || g.pending || !g.a.length || !g.b.length) return g;
        // In the first session, these players' Round 1 scores have to be in first.
        const inGame = new Set([...g.a, ...g.b]);
        if (opening && ri > 0 && n.rounds[0].games.some((x) => !x.score && [...x.a, ...x.b].some((p) => inGame.has(p)))) return { ...g, first: "wait" };
        const p = winChance(g.a, g.b, form);
        if (Math.abs(p - 0.5) > 1e-6) return { ...g, first: p > 0.5 ? "a" : "b" };
        // The draw is between the two teams, whichever side they're listed on.
        const [ka, kb] = [[...g.a].sort().join(), [...g.b].sort().join()];
        const heads = draw([n.week, ri, ...[ka, kb].sort()].join("|"));
        return { ...g, first: heads === ka < kb ? "a" : "b" };
      });
      for (const g of r.games)
        if (g.score && g.a.length === g.b.length && g.a.length <= 2) // 4-a-side DreamBreakers say little about any one player
          rateMatch({ sideA: g.a, sideB: g.b, games: [g.score], at: n.week * DAY }, (k) => form.get(k) ?? newRating(), (k, x) => void form.set(k, x));
      return { ...r, games };
    });
    out.set(n.week, { ...n, rounds });
  }
  return nights.map((n) => out.get(n.week) ?? n);
}
