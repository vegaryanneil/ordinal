import { describe, expect, it } from "vitest";
import { withFirstChoice } from "./firstChoice";
import type { LeagueGame, LeagueNight } from "./league";

const game = (a: string, b: string, score: [number, number] | null = null, court = 1): LeagueGame => ({ court, a: [...a], b: [...b], score });
const night = (rounds: LeagueGame[][], over: Partial<LeagueNight> = {}): LeagueNight => ({ week: 1, date: "2099-01-01", status: "live", present: [], rounds: rounds.map((games) => ({ games, byes: [] })), ...over });
const picks = (nights: LeagueNight[], draw: (s: string) => boolean = () => true) => withFirstChoice(nights, draw).map((n) => n.rounds.map((r) => r.games.map((g) => g.first)));

describe("first choice", () => {
  it("is a random draw in round 1 of the first session, then waits for those scores", () => {
    const n = night([[game("ab", "cd")], [game("ac", "bd")]]);
    expect(picks([n], () => true)).toEqual([[["a"], ["wait"]]]);
    expect(picks([n], () => false)).toEqual([[["b"], ["wait"]]]);
  });
  it("draws between teams, not sides, and lands on both", () => {
    const flip = (s: string) => s.includes("ab");
    expect(picks([night([[game("ba", "cd")]])], (s) => flip(s.replace("a,b", "ab")))[0][0]).toEqual(["a"]);
    expect(picks([night([[game("cd", "ba")]])], (s) => flip(s.replace("a,b", "ab")))[0][0]).toEqual(["b"]);
  });
  it("goes to the side more likely to win once round 1 is scored", () => {
    // a & b won big; c & d lost. a & e (sat out) should be favored over c & f.
    expect(picks([night([[game("ab", "cd", [11, 2])], [game("ab", "cd")], [game("cd", "ab")], [game("cf", "ae")]])])).toEqual([[[undefined], ["a"], ["b"], ["b"]]]);
  });
  it("counts how big the win was", () => {
    const n = night([[game("ab", "cd", [11, 1], 1), game("ef", "gh", [11, 9], 2)], [game("eg", "ac")], [game("ah", "eg")]]);
    const [[, , [third]]] = picks([n]);
    // a won 11–1 and h lost 11–9; e won 11–9 and g lost 11–9.
    expect(third).toBe("a");
  });
  it("only waits for the players in the game, and ignores scores nobody has confirmed", () => {
    const waiting = { ...game("ef", "gh", null, 2), pending: { score: [11, 3] as [number, number], by: "e", at: 1 } };
    expect(picks([night([[game("ab", "cd", [11, 4]), waiting], [game("ab", "cd"), game("ef", "gh", null, 2)]])])[0][1]).toEqual(["a", "wait"]);
  });
  it("uses earlier sessions from round 1 on, and the draw when it's even", () => {
    const first = night([[game("ab", "cd", [3, 11])]], { status: "done" });
    const second = night([[game("ab", "cd"), game("ef", "gh", null, 2)], [game("ab", "cd")]], { week: 2 });
    expect(picks([first, second], () => false)[1]).toEqual([["b", "b"], ["b"]]);
  });
  it("leaves scored games and sessions that aren't on alone", () => {
    expect(picks([night([[game("ab", "cd")]], { status: "done" }), night([], { week: 2, status: "planned" })])).toEqual([[[undefined]], []]);
  });
  it("works for singles and 4-a-side DreamBreakers", () => {
    expect(picks([night([[game("a", "b", [11, 5])], [game("b", "a")], [game("abcd", "efgh")]])])[0]).toEqual([[undefined], ["b"], ["a"]]);
  });
});
