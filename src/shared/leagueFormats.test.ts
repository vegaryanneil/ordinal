import { describe, expect, it } from "vitest";
import { checkScore, rng, type LeagueNight, type LeagueRound, type StandingRow } from "./league";
import { addDreambreakers, autoLineup, checkFormat, DEFAULT_FORMAT, DEFAULT_MATCH, ladderGroups, matchLabel, matchResults, squadStandings, teamNight, ladderNight, ladderOrder, rankStandings, riverFirstRound, riverNextRound, scheduleUnits, splitNextRound } from "./leagueFormats";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);

describe("format choices", () => {
  it("needs a known format and scoring", () => {
    expect(checkFormat({ kind: "ladder", scoring: "rally", winBy: 1 })).toEqual({ kind: "ladder", scoring: "rally", winBy: 1, rankBy: "wins", match: DEFAULT_MATCH });
    expect(() => checkFormat({ kind: "bracket", scoring: "rally", winBy: 2 })).toThrow(/format/);
    expect(() => checkFormat({ kind: "singles", scoring: "fast", winBy: 2 })).toThrow(/side-out or rally/);
    expect(() => checkFormat({ kind: "singles", scoring: "rally", winBy: 3 })).toThrow(/win by/);
  });

  it("checks scores against win by 1 or 2", () => {
    expect(checkScore([11, 9], 11, 2)).toEqual([11, 9]);
    expect(checkScore([12, 10], 11, 2)).toEqual([12, 10]);
    expect(() => checkScore([11, 10], 11, 2)).toThrow(/won by 2/);
    expect(() => checkScore([14, 10], 11, 2)).toThrow(/2 ahead/);
    expect(checkScore([15, 14], 15, 1)).toEqual([15, 14]);
    expect(() => checkScore([16, 14], 15, 1)).toThrow(/end at 15/);
  });
});

describe("fixed partners and singles", () => {
  it("keeps teams together and spreads opponents", () => {
    const teams = [["a", "b"], ["c", "d"], ["e", "f"], ["g", "h"]];
    const rounds = scheduleUnits(teams, 2, 3, rng(1));
    const met = new Set<string>();
    for (const r of rounds)
      for (const g of r.games) {
        expect(teams).toContainEqual(g.a);
        expect(teams).toContainEqual(g.b);
        met.add(pairKey(g.a.join(), g.b.join()));
      }
    // 4 teams over 3 rounds: everyone plays everyone once.
    expect(met.size).toBe(6);
  });

  it("plays singles one against one, sharing sit-outs", () => {
    const rounds = scheduleUnits(ids(5).map((p) => [p]), 4, 5, rng(2));
    for (const r of rounds) {
      expect(r.games).toHaveLength(2);
      expect(r.games.every((g) => g.a.length === 1 && g.b.length === 1)).toBe(true);
      expect(r.byes).toHaveLength(1);
    }
    // Five rounds, one sit-out each: everyone sits once.
    expect(new Set(rounds.flatMap((r) => r.byes)).size).toBe(5);
  });
});

describe("up and down the river", () => {
  const score = (r: LeagueRound, winners: "a" | "b") => ({ ...r, games: r.games.map((g) => ({ ...g, score: (winners === "a" ? [11, 5] : [5, 11]) as [number, number] })) });

  it("moves winners up, losers down, and splits partners", () => {
    const r1 = score(riverFirstRound(ids(12), 3, rng(3)), "a");
    const r2 = riverNextRound(r1, []);
    const court = (r: LeagueRound, c: number) => r.games.find((g) => g.court === c)!;
    const players = (r: LeagueRound, c: number) => [...court(r, c).a, ...court(r, c).b].sort();
    // Court 1: its winners stay, joined by Court 2's winners.
    expect(players(r2, 1)).toEqual([...court(r1, 1).a, ...court(r1, 2).a].sort());
    // Court 2: Court 1's losers come down, Court 3's winners come up.
    expect(players(r2, 2)).toEqual([...court(r1, 1).b, ...court(r1, 3).a].sort());
    // Court 3: Court 2's losers and Court 3's losers.
    expect(players(r2, 3)).toEqual([...court(r1, 2).b, ...court(r1, 3).b].sort());
    // Nobody keeps their partner.
    const was = new Set(r1.games.flatMap((g) => [pairKey(g.a[0], g.a[1]), pairKey(g.b[0], g.b[1])]));
    for (const g of r2.games) for (const side of [g.a, g.b]) expect(was.has(pairKey(side[0], side[1]))).toBe(false);
  });

  it("rotates sit-outs through the bottom court", () => {
    const r1 = score(riverFirstRound(ids(10), 2, rng(4)), "a");
    expect(r1.byes).toHaveLength(2);
    const r2 = riverNextRound(r1, []);
    const bottom = r2.games.find((g) => g.court === 2)!;
    for (const p of r1.byes) expect([...bottom.a, ...bottom.b]).toContain(p);
    expect(r2.byes).toHaveLength(2);
    expect(r2.byes.every((p) => !r1.byes.includes(p))).toBe(true);
  });

  it("waits for every score", () => {
    const r1 = riverFirstRound(ids(8), 2, rng(5));
    expect(() => riverNextRound(r1, [])).toThrow(/every score/);
  });
});

describe("winners stay, losers split", () => {
  const score = (r: LeagueRound, winners: "a" | "b") => ({ ...r, games: r.games.map((g) => ({ ...g, score: (winners === "a" ? [11, 5] : [5, 11]) as [number, number] })) });
  const court = (r: LeagueRound, c: number) => r.games.find((g) => g.court === c)!;

  it("keeps winners together on their court and splits losers one up, one down", () => {
    const r1 = score(riverFirstRound(ids(12), 3, rng(3)), "a");
    const r2 = splitNextRound(r1, []);
    for (const c of [1, 2, 3]) expect(court(r2, c).a).toEqual(court(r1, c).a); // winners stay, still partners
    const lost = (c: number) => court(r1, c).b;
    // Court 1 gets one of its own losers (who can't go up) and one of Court 2's (moving up).
    expect(court(r2, 1).b.filter((p) => lost(1).includes(p))).toHaveLength(1);
    expect(court(r2, 1).b.filter((p) => lost(2).includes(p))).toHaveLength(1);
    // Court 2 gets one loser down from Court 1 and one up from Court 3.
    expect(court(r2, 2).b.filter((p) => lost(1).includes(p))).toHaveLength(1);
    expect(court(r2, 2).b.filter((p) => lost(3).includes(p))).toHaveLength(1);
    // Court 3 gets one loser down from Court 2 and keeps one of its own.
    expect(court(r2, 3).b.filter((p) => lost(2).includes(p))).toHaveLength(1);
    expect(court(r2, 3).b.filter((p) => lost(3).includes(p))).toHaveLength(1);
    // Every losing pair was split up, and everyone plays.
    for (const c of [1, 2, 3]) expect(lost(c).every((p) => court(r2, c).b.includes(p))).toBe(false);
    expect(r2.games.flatMap((g) => [...g.a, ...g.b]).sort()).toEqual(ids(12).sort());
  });

  it("picks who goes up so new partners don't repeat when they can avoid it", () => {
    let r = score(riverFirstRound(ids(12), 3, rng(7)), "b");
    const rounds: LeagueRound[] = [];
    for (let i = 0; i < 4; i++) {
      const next = score(splitNextRound(r, rounds), i % 2 ? "a" : "b");
      rounds.push(r);
      r = next;
    }
    // Arrivals are new pairs each round where possible: no losing-side pair repeats round to round.
    const all = [...rounds, r];
    for (let i = 1; i < all.length; i++) {
      const before = new Set(all[i - 1].games.flatMap((g) => [pairKey(g.a[0], g.a[1]), pairKey(g.b[0], g.b[1])]));
      const winnersNow = new Set(all[i].games.map((g) => pairKey(g.a[0], g.a[1])));
      for (const g of all[i].games) if (!winnersNow.has(pairKey(g.b[0], g.b[1]))) expect(before.has(pairKey(g.b[0], g.b[1]))).toBe(false);
    }
  });

  it("swaps sit-outs in for the bottom court's losers", () => {
    const r1 = score(riverFirstRound(ids(10), 2, rng(4)), "a");
    expect(r1.byes).toHaveLength(2);
    const r2 = splitNextRound(r1, []);
    expect(r2.byes.sort()).toEqual([...court(r1, 2).b].sort());
    for (const p of r1.byes) expect(r2.games.flatMap((g) => [...g.a, ...g.b])).toContain(p);
    expect(court(r2, 2).a).toEqual(court(r1, 2).a);
  });

  it("works on one court, and waits for every score", () => {
    const r1 = score(riverFirstRound(ids(4), 1, rng(2)), "b");
    const r2 = splitNextRound(r1, []);
    expect(r2.games[0].a).toEqual(r1.games[0].b);
    expect([...r2.games[0].b].sort()).toEqual([...r1.games[0].a].sort());
    expect(() => splitNextRound(riverFirstRound(ids(8), 2, rng(5)), [])).toThrow(/every score/);
  });
});

describe("ladder", () => {
  it("fills courts of 4, with 5s at the bottom for leftovers", () => {
    expect(ladderGroups(8, 4)).toEqual([4, 4]);
    expect(ladderGroups(9, 4)).toEqual([4, 5]);
    expect(ladderGroups(14, 4)).toEqual([4, 5, 5]);
    expect(() => ladderGroups(3, 4)).toThrow(/at least 4/);
    expect(() => ladderGroups(7, 4)).toThrow(/4 or 5/);
    expect(() => ladderGroups(12, 2)).toThrow(/need 3 courts/);
  });

  it("has everyone partner everyone on their court once", () => {
    const rounds = ladderNight(ids(9), 4);
    expect(rounds).toHaveLength(5); // the court of 5 sets the length
    const partnersOn = (court: number) => {
      const seen: string[] = [];
      for (const r of rounds) for (const g of r.games.filter((x) => x.court === court)) seen.push(pairKey(g.a[0], g.a[1]), pairKey(g.b[0], g.b[1]));
      return seen;
    };
    expect(new Set(partnersOn(1)).size).toBe(6); // 4 players: 6 pairs, each once
    expect(partnersOn(1)).toHaveLength(6);
    expect(new Set(partnersOn(2)).size).toBe(10); // 5 players: 10 pairs, each once
    expect(partnersOn(2)).toHaveLength(10);
    // Courts are filled in ladder order.
    expect(new Set(rounds.flatMap((r) => r.games.filter((g) => g.court === 1).flatMap((g) => [...g.a, ...g.b])))).toEqual(new Set(ids(4)));
  });

  it("swaps the best of each court with the worst of the court above", () => {
    const order = ids(8);
    const rounds = ladderNight(order, 2);
    // p5 wins every game on Court 2; p4 loses every game on Court 1.
    for (const r of rounds)
      for (const g of r.games) {
        const aWins = g.court === 1 ? !g.a.includes("p4") : g.a.includes("p5");
        g.score = aWins ? [11, 6] : [6, 11];
      }
    const night: LeagueNight = { week: 1, date: "2099-01-01", status: "done", present: order, rounds };
    const next = ladderOrder(order, [night]);
    expect(next.indexOf("p5")).toBe(3);
    expect(next.indexOf("p4")).toBe(4);
    // Unfinished nights don't count, and new players start at the bottom.
    expect(ladderOrder([...order, "new"], [{ ...night, status: "live" }])).toEqual([...order, "new"]);
  });

  it("keeps the place of anyone who missed the night", () => {
    const order = ["top", ...ids(4), "away"];
    const here = ids(4);
    const rounds = ladderNight(here, 1);
    for (const r of rounds) for (const g of r.games) g.score = g.a.includes("p4") ? [11, 0] : [0, 11];
    const next = ladderOrder(order, [{ week: 1, date: "2099-01-01", status: "done", present: here, rounds }]);
    expect(next[0]).toBe("top");
    expect(next[5]).toBe("away");
    expect(next[1]).toBe("p4");
  });
});

describe("standings", () => {
  const row = (userId: string, wins: number, played: number): StandingRow => ({ userId, name: userId, nights: 1, played, wins, losses: played - wins, pointsFor: 0, pointsAgainst: 0 });
  it("ranks by wins or win percentage", () => {
    const rows = [row("busy", 6, 12), row("rare", 3, 3)];
    expect(rankStandings(rows, { ...DEFAULT_FORMAT, rankBy: "wins" }).map((r) => r.userId)).toEqual(["busy", "rare"]);
    expect(rankStandings(rows, { ...DEFAULT_FORMAT, rankBy: "winPct" }).map((r) => r.userId)).toEqual(["rare", "busy"]);
  });
});

describe("team leagues", () => {
  const squads = [
    { id: "hawks", name: "Hawks", players: ["h1", "h2", "h3", "h4"] },
    { id: "owls", name: "Owls", players: ["o1", "o2", "o3", "o4", "o5"] },
    { id: "jays", name: "Jays", players: ["j1", "j2", "j3", "j4"] },
    { id: "wrens", name: "Wrens", players: ["w1", "w2"] },
  ];
  const all = squads.flatMap((s) => s.players);

  it("describes and checks the match", () => {
    expect(matchLabel(DEFAULT_MATCH)).toBe("Women's doubles, Men's doubles, 2 × Mixed doubles + DreamBreaker if tied");
    expect(() => checkFormat({ kind: "team", scoring: "rally", winBy: 2, match: { slots: [], dreambreaker: true } })).toThrow(/at least one game/);
    expect(() => checkFormat({ kind: "team", scoring: "rally", winBy: 2, match: { slots: ["open", "tennis"] } })).toThrow(/type for every game/);
  });

  it("shares the games fairly across a team", () => {
    const lineup = autoLineup(["a", "b", "c", "d"], ["wd", "md", "mx", "mx"]);
    const counts = new Map<string, number>();
    for (const side of lineup) for (const p of side) counts.set(p, (counts.get(p) ?? 0) + 1);
    expect([...counts.values()]).toEqual([2, 2, 2, 2]);
    // No partnership repeats across the four games.
    expect(new Set(lineup.map((s) => [...s].sort().join())).size).toBe(4);
  });

  it("pairs teams that haven't met, one match per court, game by game", () => {
    const night1 = teamNight(squads, all, DEFAULT_MATCH, 4, [], rng(7));
    expect(night1).toHaveLength(4); // one round per game of the match
    const matches1 = new Set(night1[0].games.map((g) => [g.match!.a, g.match!.b].sort().join()));
    expect(matches1.size).toBe(2);
    for (const r of night1) for (const g of r.games) expect([g.a.length, g.b.length]).toEqual([2, 2]);
    // Next night avoids the same matchups.
    const done: LeagueNight = { week: 1, date: "2099-01-01", status: "done", present: all, rounds: night1 };
    const night2 = teamNight(squads, all, DEFAULT_MATCH, 4, [done], rng(8));
    for (const g of night2[0].games) expect(matches1.has([g.match!.a, g.match!.b].sort().join())).toBe(false);
  });

  it("sits out teams without enough players", () => {
    const rounds = teamNight(squads, [...squads[0].players, ...squads[1].players, "w1"], DEFAULT_MATCH, 4, [], rng(9));
    expect(rounds[0].games).toHaveLength(1);
    expect(rounds[0].byes).toContain("w1");
  });

  it("adds a DreamBreaker to a tied match and decides it", () => {
    const rounds = teamNight(squads.slice(0, 2), all, DEFAULT_MATCH, 1, [], rng(10));
    const night: LeagueNight = { week: 1, date: "2099-01-01", status: "live", present: all, rounds };
    rounds.forEach((r, i) => (r.games[0].score = i % 2 === 0 ? [11, 5] : [5, 11]));
    expect(matchResults(night)[0]).toMatchObject({ games: [2, 2], tied: true, winner: null });
    expect(addDreambreakers(night, squads)).toBe(true);
    expect(night.rounds).toHaveLength(5);
    const db = night.rounds[4].games[0];
    expect(db.match!.slot).toBe("dreambreaker");
    expect(db.a.length).toBe(4);
    db.score = [21, 19];
    const m = matchResults(night)[0];
    expect(m.games).toEqual([3, 2]);
    expect(m.winner).toBe(db.match!.a);
    const table = squadStandings([night], squads, DEFAULT_FORMAT);
    expect(table[0]).toMatchObject({ userId: db.match!.a, wins: 1, gamesWon: 3, gamesLost: 2 });
  });
});
