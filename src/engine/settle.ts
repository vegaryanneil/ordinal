import { autoConfirm, submitScore } from "./actions";
import { Resolver } from "./resolve";
import { dispatch } from "./scheduler";
import { randomScore } from "./scoring";
import type { TournamentState } from "./types";

/** Runs the automatic steps after every change: auto-confirm, then fill free courts. */
export function settle(s: TournamentState, now: number): TournamentState {
  let next = autoConfirm(s, now);
  if (next.settings.autoDispatch) next = dispatch(next, now).state;
  return next;
}

/** Demo helper: give every match that's on court a random final score. */
export function finishOnCourt(s: TournamentState, now: number, rand: () => number = Math.random): { state: TournamentState; count: number } {
  const r = new Resolver(s);
  let count = 0;
  // Pretend they finished a while ago so rest rules don't block the next wave.
  const t = now - (s.settings.restMinutes + 1) * 60_000;
  for (const matchId of Object.keys(s.assignments)) {
    const res = submitScore(s, matchId, randomScore(r.view(matchId).def.rules, rand), { role: "director", name: "Simulator" }, t);
    if (res.ok) {
      s = res.state;
      count++;
    }
  }
  return { state: s, count };
}
