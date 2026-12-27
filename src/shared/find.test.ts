import { describe, expect, it } from "vitest";
import { allLeagues, findType, matchesLeague, type FoundLeague, type LeagueFilters } from "./find";
import type { ActiveLeague, LeagueSummary } from "./league";

const active = (o: Partial<ActiveLeague>): ActiveLeague => ({
  id: null, name: "Bay Ladder", city: "Austin", state: "TX", schedule: "Tuesdays", week: 2, weeks: 6, players: 8, live: false, format: "Ladder", ...o,
});
const any: LeagueFilters = { name: "", state: "", city: "" };

describe("Find events", () => {
  it("needs tournaments or leagues picked; older links with filters are tournaments", () => {
    const of = (s: string) => findType(new URLSearchParams(s));
    expect(of("")).toBeNull();
    expect(of("type=")).toBeNull();
    expect(of("type=nonsense")).toBeNull();
    expect(of("type=leagues&state=TX")).toBe("leagues");
    expect(of("type=tournaments")).toBe("tournaments");
    expect(of("state=TX&open=1")).toBe("tournaments");
  });

  it("lists your current leagues once, then other people's", () => {
    const mine = (id: string, nextNight: string | null) => ({ id, name: id, nextNight }) as LeagueSummary;
    const list = allLeagues([mine("a", "2099-01-01"), mine("over", null), mine("last", null)], [active({ id: "a" }), active({ id: "last" }), active({})]);
    expect(list.map((f) => f.mine?.id ?? f.active?.name)).toEqual(["a", "last", "Bay Ladder"]);
  });

  it("filters leagues by name, state and city", () => {
    const l: FoundLeague = { active: active({}) };
    const hit = (by: Partial<LeagueFilters>) => matchesLeague(l, { ...any, ...by });
    expect(hit({})).toBe(true);
    expect([hit({ name: " bay " }), hit({ name: "LADDER" }), hit({ name: "austin" })]).toEqual([true, true, false]);
    expect([hit({ state: "TX" }), hit({ state: "FL" })]).toEqual([true, false]);
    expect([hit({ city: "austin, tx" }), hit({ city: "Dallas, TX" })]).toEqual([true, false]);
    expect(hit({ name: "bay", state: "FL" })).toBe(false);
  });
});
