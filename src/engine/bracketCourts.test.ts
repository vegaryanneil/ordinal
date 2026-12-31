import { describe, expect, it } from "vitest";
import { dispatch, estimateWaits, eventCourtIds } from "./scheduler";
import { applyScenario, simulate } from "./simulate";
import { addEvent, addPlayers, emptyTournament } from "./tournament";
import type { TournamentState } from "./types";

const T0 = Date.UTC(2027, 2, 6, 15);
const MIN = 60_000;
const RULES = { gamesToWin: 1 as const, pointsToWin: 11, winBy: 2 };

/** `names.length` singles brackets of `size` players each. */
function day(courts: number, per: number, names: string[], size = 8, format: "se" | "de" | "rr" | "pools_se" = "se"): TournamentState {
  let s = emptyTournament({ id: "d", name: "Day", venue: "", dates: "", courts });
  s = { ...s, settings: { ...s.settings, restMinutes: 0, courtsPerBracket: per } };
  for (const n of names) {
    const ids = Array.from({ length: size }, (_, i) => `${n}${i + 1}`);
    s = addPlayers(s, ids.map((id) => ({ id, name: id })));
    s = addEvent(s, { id: n, name: n, startsAt: "", format, rules: RULES, playoffRules: RULES, pools: 2, advancePerPool: 2 }, ids.map((id) => [id]));
  }
  return s;
}
const courtNumbers = (ids: string[] | null) => ids?.map((id) => Number(id.slice(1)));

describe("courts per bracket", () => {
  it("starts three brackets side by side on nine courts, and the fourth waits", () => {
    const { state, held } = dispatch(day(9, 3, ["M35", "W35", "M40", "W40"]), T0);
    expect(courtNumbers(eventCourtIds(state, "M35"))).toEqual([1, 2, 3]);
    expect(courtNumbers(eventCourtIds(state, "W35"))).toEqual([4, 5, 6]);
    expect(courtNumbers(eventCourtIds(state, "M40"))).toEqual([7, 8, 9]);
    expect(state.bracketCourts).not.toHaveProperty("W40");
    expect(held.find((h) => state.matches[h.matchId].eventId === "W40")?.reason).toMatch(/another bracket/);
    // No wait time for a bracket still in line, since nobody can say yet.
    const waits = estimateWaits(state, 20, T0);
    expect([...waits.keys()].some((id) => state.matches[id].eventId === "W40")).toBe(false);
    expect(waits.size).toBeGreaterThan(0);
    // Nothing changed, so nothing to save.
    expect(dispatch(state, T0).state).toBe(state);
  });

  it("passes a bracket's courts on as its teams are knocked out", () => {
    const r = simulate(day(3, 3, ["A", "B"]), T0);
    const slots = r.courts.flatMap((c) => c.slots).sort((x, y) => x.start - y.start);
    const firstB = slots.find((x) => x.eventId === "B")!;
    const lastA = slots.filter((x) => x.eventId === "A").at(-1)!;
    // B gets a court while A is still finishing, but not while A has teams for all three.
    expect(firstB.start).toBeGreaterThan(T0);
    expect(firstB.start).toBeLessThan(lastA.end);
    expect(r.events.every((e) => !e.stuck)).toBe(true);
  });

  it("never puts a bracket on more courts than its limit, in any format, and always finishes", () => {
    for (const format of ["se", "de", "rr", "pools_se"] as const)
      for (const per of [1, 2, 3]) {
        const r = simulate(day(7, per, ["A", "B", "C", "D", "E"], 9, format), T0);
        expect(r.events.map((e) => e.stuck)).toEqual([null, null, null, null, null]);
        const slots = r.courts.flatMap((c) => c.slots);
        for (const x of slots) {
          const same = slots.filter((y) => y.eventId === x.eventId && y.start <= x.start && y.end > x.start);
          expect(same.length).toBeLessThanOrEqual(per);
        }
      }
  });

  it("starts brackets in order of start time", () => {
    const s = applyScenario(day(3, 3, ["A", "B"]), { events: { A: { callFrom: T0 + 30 * MIN }, B: { callFrom: T0 } } });
    const r = simulate(s, T0);
    expect(r.events.find((e) => e.eventId === "B")!.firstStart).toBe(T0);
    expect(r.events.find((e) => e.eventId === "A")!.firstStart).toBeGreaterThanOrEqual(T0 + 30 * MIN);
  });

  it("keeps courts the director set, and gives the others what's left", () => {
    const { state } = dispatch(applyScenario(day(6, 3, ["A", "B"]), { events: { B: { courtIds: ["c1", "c2", "c3"] } } }), T0);
    expect(courtNumbers(eventCourtIds(state, "A"))).toEqual([4, 5, 6]);
    expect(courtNumbers(eventCourtIds(state, "B"))).toEqual([1, 2, 3]);
  });

  it("doesn't hold courts for a bracket whose players aren't here", () => {
    let s = day(3, 3, ["A", "B"]);
    s = { ...s, settings: { ...s.settings, requireCheckIn: true }, players: Object.fromEntries(Object.entries(s.players).map(([id, p]) => [id, id.startsWith("B") ? { ...p, checkedInAt: T0 } : p])) };
    const { state } = dispatch(s, T0);
    expect(courtNumbers(eventCourtIds(state, "B"))).toEqual([1, 2, 3]);
    expect(Object.keys(state.assignments)).toHaveLength(3);
  });

  it("counts only the hours of play when brackets are days apart", () => {
    const r = simulate(applyScenario(day(3, 3, ["A", "B"]), { events: { B: { callFrom: T0 + 48 * 60 * MIN } } }), T0);
    expect(r.playMinutes).toBeLessThan(6 * 60);
    expect(r.utilization).toBeGreaterThan(0.5);
  });

  it("doesn't count waiting for a turn as waiting for a court", () => {
    const alone = simulate(day(1, 1, ["B"]), T0).events[0].longestWaitMinutes;
    expect(simulate(day(1, 1, ["A", "B"]), T0).events[1].longestWaitMinutes).toBe(alone);
  });

  it("doesn't start a bracket whose players are all still playing in another one", () => {
    let s = day(4, 2, ["A", "B", "C"], 4);
    // B has the same players as A.
    s = { ...s, teams: Object.fromEntries(Object.entries(s.teams).map(([id, t]) => [id, { ...t, playerIds: t.playerIds.map((p) => p.replace("B", "A")) }])) };
    const { state } = dispatch(s, T0);
    expect(Object.keys(state.bracketCourts!)).toEqual(["A", "C"]);
    expect(Object.keys(state.assignments)).toHaveLength(4);
    expect(simulate(s, T0).events.every((e) => !e.stuck)).toBe(true);
  });

  it("changes nothing when it's off", () => {
    const { state } = dispatch(day(9, 0, ["A", "B"]), T0);
    expect(state.bracketCourts).toBeUndefined();
    expect(eventCourtIds(state, "A")).toBeNull();
    expect(Object.keys(state.assignments)).toHaveLength(8);
  });
});
