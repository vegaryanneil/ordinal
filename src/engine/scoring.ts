import type { GameScore, ScoringRules } from "./types";

export function describeRules(r: ScoringRules): string {
  const games = r.gamesToWin === 1 ? "1 game" : "Best of 3";
  const cap = r.cap ? `, cap ${r.cap}` : "";
  return `${games} to ${r.pointsToWin}, win by ${r.winBy}${cap}`;
}

/** Returns an error message, or null when the game score is legal. */
export function validateGame([x, y]: GameScore, r: ScoringRules): string | null {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0) return "Scores must be whole numbers.";
  if (x === y) return "A game can't end in a tie.";
  const w = Math.max(x, y);
  const l = Math.min(x, y);
  if (r.cap !== undefined && w > r.cap) return `Games are capped at ${r.cap}.`;
  if (r.cap !== undefined && w === r.cap) return null; // cap reached: any lower losing score is legal
  if (w < r.pointsToWin) return `The winner needs at least ${r.pointsToWin} points.`;
  if (w - l < r.winBy) return `Games must be won by ${r.winBy}.`;
  if (w > r.pointsToWin && w - l !== r.winBy)
    return `Past ${r.pointsToWin}, the game ends as soon as someone leads by ${r.winBy} (e.g. ${w}-${w - r.winBy}).`;
  return null;
}

/** Validates a full match. Returns an error message or null. */
export function validateMatch(games: GameScore[], r: ScoringRules): string | null {
  if (games.length === 0) return "Enter at least one game.";
  let a = 0;
  let b = 0;
  for (let i = 0; i < games.length; i++) {
    if (a === r.gamesToWin || b === r.gamesToWin) return "Too many games: the match was already decided.";
    const err = validateGame(games[i], r);
    if (err) return `Game ${i + 1}: ${err}`;
    if (games[i][0] > games[i][1]) a++;
    else b++;
  }
  if (a !== r.gamesToWin && b !== r.gamesToWin) return `The match isn't finished: someone needs ${r.gamesToWin} game wins.`;
  return null;
}

/** 0 when side A won, 1 when side B won. Assumes a validated score. */
export function matchWinnerSide(games: GameScore[]): 0 | 1 {
  let a = 0;
  let b = 0;
  for (const [x, y] of games) x > y ? a++ : b++;
  return a > b ? 0 : 1;
}

/** Generates a random legal score; used by the demo "simulate" tool. */
export function randomScore(r: ScoringRules, rand: () => number = Math.random): GameScore[] {
  const games: GameScore[] = [];
  let a = 0;
  let b = 0;
  while (a < r.gamesToWin && b < r.gamesToWin) {
    const aWins = rand() < 0.5;
    let w = r.pointsToWin;
    let l = Math.floor(rand() * (r.pointsToWin - r.winBy + 1));
    if (rand() < 0.15) {
      // deuce game
      const extra = Math.floor(rand() * 3);
      w = r.pointsToWin + extra;
      if (r.cap !== undefined && w > r.cap) w = r.cap;
      l = w === r.cap ? w - 1 : w - r.winBy;
    }
    games.push(aWins ? [w, l] : [l, w]);
    aWins ? a++ : b++;
  }
  return games;
}
