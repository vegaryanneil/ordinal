import { describe, expect, it } from "vitest";
import { rankTeams, teamTotal } from "./seeding";

const p = (ors: number | null, dupr: number | null) => ({ ors, dupr });

describe("rankTeams", () => {
  it("orders by combined rating and keeps ties in their current order", () => {
    const teams = [
      { id: "a", players: [p(3, null), p(3.5, null)] }, // 6.5
      { id: "b", players: [p(4, null), p(3, null)] }, // 7
      { id: "c", players: [p(3.25, null), p(3.25, null)] }, // 6.5, after a
    ];
    expect(rankTeams(teams, "ors")).toEqual({ order: ["b", "a", "c"], unrated: 0 });
  });

  it("'either' takes the higher rating for each player", () => {
    expect(teamTotal({ id: "x", players: [p(3.1, 3.6), p(4, null)] }, "either")).toBe(7.6);
    expect(teamTotal({ id: "x", players: [p(3.1, 3.6), p(4, null)] }, "dupr")).toBeNull();
  });

  it("puts teams with an empty spot or unrated player last", () => {
    const teams = [
      { id: "open", players: [p(5, 5), null] },
      { id: "unrated", players: [p(null, null), p(4, 4)] },
      { id: "rated", players: [p(2, 2), p(2, 2)] },
    ];
    expect(rankTeams(teams, "dupr")).toEqual({ order: ["rated", "open", "unrated"], unrated: 2 });
  });
});
