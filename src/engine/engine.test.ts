import { describe, expect, it } from "vitest";
import { followAlerts } from "./alerts";
import { confirmScore, setEventSchedule, submitScore, type Actor } from "./actions";
import { circleSchedule, seedOrder, type EventConfig } from "./formats";
import { Resolver } from "./resolve";
import { dispatch, estimateWaits } from "./scheduler";
import { randomScore, validateGame, validateMatch } from "./scoring";
import { addEvent, addPlayers, emptyTournament, mulberry32 } from "./tournament";
import { BYE, type GameScore, type Id, type ScoringRules, type TournamentState } from "./types";

const R11: ScoringRules = { gamesToWin: 1, pointsToWin: 11, winBy: 2 };
const TD: Actor = { role: "director", name: "TD" };

function setup(n: number, cfg: Partial<Omit<EventConfig, "teamIds">>, perTeam = 1): TournamentState {
  let s = emptyTournament({ id: "t", name: "Test", venue: "", dates: "", courts: 4 });
  const players = Array.from({ length: n * perTeam }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}` }));
  s = addPlayers(s, players);
  const entries = Array.from({ length: n }, (_, i) => players.slice(i * perTeam, i * perTeam + perTeam).map((p) => p.id));
  return addEvent(s, { id: "e", name: "Event", startsAt: "", format: "se", rules: R11, ...cfg }, entries);
}

/** Plays every playable match with random director scores until nothing is left. */
function playAll(s: TournamentState, seed = 1): TournamentState {
  const rand = mulberry32(seed);
  for (let guard = 0; guard < 500; guard++) {
    const ready = new Resolver(s).allMatches().filter((v) => v.status === "ready");
    if (!ready.length) return s;
    for (const v of ready) {
      const res = submitScore(s, v.def.id, randomScore(v.def.rules, rand), TD, guard);
      if (!res.ok) throw new Error(res.error);
      s = res.state;
    }
  }
  throw new Error("did not finish");
}

function lossesByTeam(s: TournamentState) {
  const losses = new Map<Id, number>();
  for (const v of new Resolver(s).allMatches()) {
    if (v.status === "final" && v.loser && v.loser !== BYE) losses.set(v.loser, (losses.get(v.loser) ?? 0) + 1);
  }
  return losses;
}

describe("scoring", () => {
  it("validates pickleball game scores", () => {
    expect(validateGame([11, 9], R11)).toBeNull();
    expect(validateGame([11, 10], R11)).not.toBeNull();
    expect(validateGame([12, 10], R11)).toBeNull();
    expect(validateGame([13, 10], R11)).not.toBeNull();
    expect(validateGame([10, 8], R11)).not.toBeNull();
    expect(validateGame([9, 9], R11)).not.toBeNull();
    const capped: ScoringRules = { gamesToWin: 1, pointsToWin: 11, winBy: 2, cap: 15 };
    expect(validateGame([15, 14], capped)).toBeNull();
    expect(validateGame([16, 14], capped)).not.toBeNull();
  });

  it("validates whole matches", () => {
    const bo3: ScoringRules = { gamesToWin: 2, pointsToWin: 11, winBy: 2 };
    expect(validateMatch([[11, 5], [11, 7]], bo3)).toBeNull();
    expect(validateMatch([[11, 5]], bo3)).not.toBeNull();
    expect(validateMatch([[11, 5], [11, 7], [11, 3]], bo3)).not.toBeNull();
    expect(validateMatch([[11, 5], [7, 11], [11, 3]], bo3)).toBeNull();
  });

  it("random scores are always legal", () => {
    const rand = mulberry32(7);
    for (const r of [R11, { gamesToWin: 2, pointsToWin: 15, winBy: 2, cap: 17 } as ScoringRules])
      for (let i = 0; i < 300; i++) expect(validateMatch(randomScore(r, rand), r)).toBeNull();
  });
});

describe("generators", () => {
  it("seeds brackets so top seeds meet last", () => {
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it.each([3, 4, 5, 6, 7, 8])("round robin of %i: everyone plays everyone once, nobody twice in a round", (n) => {
    const rounds = circleSchedule(n);
    const pairs = new Set<string>();
    for (const round of rounds) {
      const seen = new Set<number>();
      for (const [a, b] of round) {
        expect(seen.has(a) || seen.has(b)).toBe(false);
        seen.add(a);
        seen.add(b);
        pairs.add([a, b].sort().join("-"));
      }
    }
    expect(pairs.size).toBe((n * (n - 1)) / 2);
  });
});

describe("single elimination", () => {
  it("gives byes to top seeds and finishes with medals", () => {
    let s = setup(7, { format: "se", thirdPlace: true });
    const r = new Resolver(s);
    const byes = r.allMatches().filter((v) => v.status === "bye");
    expect(byes).toHaveLength(1);
    expect(byes[0].winner).toBe("e-t1"); // seed 1 gets the bye
    s = playAll(s);
    const places = new Resolver(s).placements("e");
    expect(places.map((p) => p.place)).toEqual([1, 2, 3]);
    const losses = lossesByTeam(s);
    // champion and 3rd place each lost 0 / 1, everyone else exactly 1
    expect([...losses.values()].every((l) => l <= 2)).toBe(true);
  });
});

describe("double elimination", () => {
  it.each([4, 5, 6, 8, 11, 16])("with %i teams every team except the champion is out after exactly 2 losses", (n) => {
    for (const seed of [1, 2, 3, 4, 5]) {
      let s = setup(n, { format: "de", gfReset: true });
      s = playAll(s, seed);
      const r = new Resolver(s);
      const left = r.allMatches().filter((v) => !["final", "bye", "skipped"].includes(v.status));
      expect(left).toEqual([]);
      const [champ] = r.placements("e");
      expect(champ).toBeDefined();
      const losses = lossesByTeam(s);
      for (let i = 1; i <= n; i++) {
        const t = `e-t${i}`;
        if (t === champ.teamId) expect(losses.get(t) ?? 0).toBeLessThanOrEqual(1);
        else expect(losses.get(t)).toBe(2);
      }
    }
  });

  it("skips the reset final when the winners-bracket champion wins", () => {
    let s = setup(4, { format: "de", gfReset: true });
    // Always let side A win: the winners-bracket champion is side A of the grand final.
    for (let i = 0; i < 20; i++) {
      const ready = new Resolver(s).allMatches().filter((v) => v.status === "ready");
      if (!ready.length) break;
      for (const v of ready) {
        const res = submitScore(s, v.def.id, [[11, 3]], TD, 0);
        if (!res.ok) throw new Error(res.error);
        s = res.state;
      }
    }
    const gf2 = new Resolver(s).allMatches().find((v) => v.def.bracket === "GF2")!;
    expect(gf2.status).toBe("skipped");
  });
});

describe("pools into playoff", () => {
  it("crosses pools in the first playoff round (A1 v B2, B1 v A2)", () => {
    let s = setup(8, { format: "pools_se", pools: 2, advancePerPool: 2 });
    const r0 = new Resolver(s);
    const playoff = r0.allMatches().filter((v) => v.def.stageId === "e-s2");
    expect(playoff.every((v) => v.status === "waiting")).toBe(true);
    // play only pool matches
    s = playAll(s, 3);
    const r = new Resolver(s);
    const A = r.standings("e-s1", "e-pA").rows;
    const B = r.standings("e-s1", "e-pB").rows;
    const round1 = r.allMatches().filter((v) => v.def.stageId === "e-s2" && v.def.round === 1);
    const pairs = round1.map((v) => [v.teamA, v.teamB].sort().join("|")).sort();
    expect(pairs).toEqual([[A[0].teamId, B[1].teamId].sort().join("|"), [B[0].teamId, A[1].teamId].sort().join("|")].sort());
  });
});

describe("round robin standings", () => {
  it("breaks a 3-way tie by point differential and explains why", () => {
    let s = setup(3, { format: "rr" });
    const r0 = new Resolver(s);
    // t1 beats t2 by 10, t2 beats t3 by 2, t3 beats t1 by 2 -> all 1-1, h2h wins equal
    const want: Record<string, [string, number]> = { "e-t1|e-t2": ["e-t1", 10], "e-t2|e-t3": ["e-t2", 2], "e-t1|e-t3": ["e-t3", 2] };
    for (const v of r0.allMatches()) {
      const key = [v.teamA, v.teamB].sort().join("|");
      const [w, margin] = want[key];
      const g: GameScore = v.teamA === w ? [11, 11 - margin] : [11 - margin, 11];
      const res = submitScore(s, v.def.id, [g], TD, 0);
      if (!res.ok) throw new Error(res.error);
      s = res.state;
    }
    const st = new Resolver(s).standings("e-s1", "e-p1");
    expect(st.complete).toBe(true);
    expect(st.rows.map((r) => r.teamId)).toEqual(["e-t1", "e-t3", "e-t2"]);
    expect(st.rows[0].why).toMatch(/point differential/);
  });
});

describe("score workflow and corrections", () => {
  it("player scores wait for the other team to confirm", () => {
    let s = setup(2, { format: "se" }, 2);
    const m = Object.keys(s.matches)[0];
    const p1: Actor = { role: "player", playerId: "p1", name: "P1" };
    const p2: Actor = { role: "player", playerId: "p2", name: "P2" }; // same team as p1
    const p3: Actor = { role: "player", playerId: "p3", name: "P3" }; // opponent
    const res = submitScore(s, m, [[11, 4]], p1, 0);
    expect(res.ok).toBe(true);
    s = (res as { state: TournamentState }).state;
    expect(new Resolver(s).view(m).status).toBe("awaiting_confirm");
    expect(new Resolver(s).placements("e")).toEqual([]);
    expect(confirmScore(s, m, p2).ok).toBe(false);
    const c = confirmScore(s, m, p3);
    expect(c.ok).toBe(true);
    expect(new Resolver((c as { state: TournamentState }).state).view(m).status).toBe("final");
  });

  it("outsiders can't enter scores", () => {
    const s = setup(4, { format: "se" });
    const m = Object.values(s.matches).find((d) => d.round === 1)!;
    const outsider: Actor = { role: "player", playerId: "p99", name: "X" };
    expect(submitScore(s, m.id, [[11, 2]], outsider, 0).ok).toBe(false);
  });

  it("flags downstream results as conflicts when an earlier score is corrected", () => {
    let s = setup(4, { format: "se" });
    s = playAll(s, 9);
    const r = new Resolver(s);
    const semi = r.allMatches().find((v) => v.def.round === 1)!;
    const flipped: GameScore[] = semi.result!.games.map(([a, b]) => [b, a]);
    const res = submitScore(s, semi.def.id, flipped, TD, 0);
    if (!res.ok) throw new Error(res.error);
    const final = new Resolver(res.state).allMatches().find((v) => v.def.round === 2)!;
    expect(final.status).toBe("conflict");
  });
});

describe("court dispatcher", () => {
  it("never puts a player on two courts at once", () => {
    let s = emptyTournament({ id: "t", name: "", venue: "", dates: "", courts: 4 });
    s = addPlayers(s, Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}` })));
    s = addEvent(s, { id: "md", name: "MD", startsAt: "", format: "se", rules: R11 }, [["p1", "p2"], ["p3", "p4"]]);
    s = addEvent(s, { id: "mx", name: "MX", startsAt: "", format: "se", rules: R11 }, [["p1", "p5"], ["p6", "p7"]]);
    const d = dispatch(s, 0);
    expect(d.assigned).toHaveLength(1);
    expect(d.held).toHaveLength(1);
    expect(d.held[0].reason).toMatch(/P1/);
  });

  it("respects minimum rest", () => {
    let s = setup(4, { format: "se" }, 1);
    s = { ...s, settings: { ...s.settings, restMinutes: 10 } };
    const round1 = Object.values(s.matches).filter((m) => m.round === 1);
    for (const m of round1) {
      const res = submitScore(s, m.id, [[11, 1]], TD, 0);
      if (!res.ok) throw new Error(res.error);
      s = res.state;
    }
    expect(dispatch(s, 5 * 60_000).assigned).toHaveLength(0);
    expect(dispatch(s, 11 * 60_000).assigned).toHaveLength(1);
  });
});

describe("event start times", () => {
  const HOUR = 3_600_000;
  it("doesn't call matches before the courts-open time, then calls them automatically", () => {
    const s = setup(4, { callFrom: 10 * HOUR });
    const early = dispatch(s, 9 * HOUR);
    expect(early.assigned).toHaveLength(0);
    expect(early.held[0].reason).toMatch(/^Event starts /);
    expect(estimateWaits(s, 20, 9 * HOUR).size).toBe(0);
    expect(dispatch(s, 10 * HOUR).assigned).toHaveLength(2);
  });

  it("a paused event waits; resuming or starting now releases it", () => {
    let s = setup(4, { callFrom: 10 * HOUR });
    s = (setEventSchedule(s, "e", { paused: true, callFrom: null }) as { state: TournamentState }).state;
    expect(dispatch(s, 0).held[0].reason).toMatch(/paused/);
    s = (setEventSchedule(s, "e", { paused: false }) as { state: TournamentState }).state;
    expect(dispatch(s, 0).assigned).toHaveLength(2);
  });

  it("other events keep using courts while one waits", () => {
    let t = emptyTournament({ id: "t", name: "T", venue: "", dates: "", courts: 4 });
    t = addPlayers(t, Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, name: `Q${i}` })));
    t = addEvent(t, { id: "later", name: "Later", startsAt: "", format: "se", rules: R11, callFrom: 10 * HOUR }, [["q0"], ["q1"], ["q2"], ["q3"]]);
    t = addEvent(t, { id: "now", name: "Now", startsAt: "", format: "se", rules: R11 }, [["q4"], ["q5"], ["q6"], ["q7"]]);
    const d = dispatch(t, 0);
    expect(d.assigned.map((a) => t.matches[a.matchId].eventId)).toEqual(["now", "now"]);
  });
});

describe("follow alerts", () => {
  it("announces court calls, results from the followed side, and the winner", () => {
    const s0 = setup(2, { name: "Open" }, 2); // p1/p2 vs p3/p4, one final
    const s1 = dispatch(s0, 0).state;
    const called = followAlerts(s0, s1, { players: ["p3"], events: [] });
    expect(called.map((a) => a.text)).toEqual(["P3 is up on Court 1 · Open #1"]);

    const done = submitScore(s1, "e-m1", [[11, 4]], TD, 1) as { state: TournamentState };
    const res = followAlerts(s1, done.state, { players: ["p3", "p4"], events: ["e"] });
    expect(res.map((a) => a.text)).toEqual(["P3 / P4 lost 4–11 vs P1 / P2 · Open #1", "Open: P1 / P2 won gold"]);
    expect(res[0].href).toBe("/events/e?match=1");
  });

  it("says You for the viewer and stays quiet for unrelated changes", () => {
    const s0 = setup(2, {}, 2);
    const s1 = dispatch(s0, 0).state;
    expect(followAlerts(s0, s1, { players: [], events: [], me: "p1" })[0].text).toMatch(/^You are up/);
    expect(followAlerts(s0, s1, { players: ["nobody"], events: [] })).toEqual([]);
  });

  it("a followed bracket announces its start once", () => {
    const s0 = setup(4, {});
    const s1 = dispatch(s0, 0).state;
    const a = followAlerts(s0, s1, { players: [], events: ["e"] });
    expect(a.map((x) => x.text)).toEqual(["Event has started (#1 on Court 1)"]); // two matches start, one alert
  });
});
