import { describe, expect, it } from "vitest";
import { buildDemo } from "../demo";
import { simulate, applyScenario, addPlannedEvents, matchMinutes, DEFAULT_TIMING } from "./simulate";
import { addEvent, addPlayers, emptyTournament } from "./tournament";
import type { TournamentState } from "./types";

const T0 = Date.UTC(2027, 2, 6, 15);
const MIN = 60_000;
const ONE_GAME = { gamesToWin: 1 as const, pointsToWin: 11, winBy: 2 };

/** One 8-team single-elimination bracket (7 matches of 15 min) on `courts` courts. */
function bracket(courts: number, rest = 0): TournamentState {
  let s = emptyTournament({ id: "sim", name: "Sim", venue: "", dates: "", courts });
  s = { ...s, settings: { ...s.settings, restMinutes: rest } };
  s = addPlayers(s, Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}` })));
  return addEvent(s, { id: "e1", name: "Open", startsAt: "", format: "se", rules: ONE_GAME }, Array.from({ length: 8 }, (_, i) => [`p${i + 1}`]));
}

describe("schedule simulator", () => {
  it("match length: one game ≈ 15 min, best of 3 to 11 ≈ 33 min", () => {
    expect(matchMinutes(ONE_GAME)).toBe(15);
    expect(matchMinutes({ ...ONE_GAME, gamesToWin: 2 })).toBe(33);
    expect(matchMinutes({ ...ONE_GAME, pointsToWin: 15 }, { minutesPerGame: 11, changeoverMinutes: 0 })).toBe(15);
  });

  it("projects the finish of a bracket from rounds, courts and rest", () => {
    // 2 courts, no rest: quarterfinals 0–15 and 15–30, semis 30–45, final 45–60
    const r = simulate(bracket(2), T0);
    expect(r.events[0]).toMatchObject({ matches: 7, played: 0, firstStart: T0, finish: T0 + 60 * MIN, stuck: null });
    expect(r.end).toBe(T0 + 60 * MIN);
    expect(r.courts.map((c) => c.busyMinutes)).toEqual([60, 45]);
    expect(r.utilization).toBeCloseTo(105 / 120);
    // The longest wait, not the total: two quarterfinals wait 15 min for a court, and so does the first semi (ready at 15, court free at 30)
    expect(r.events[0].longestWaitMinutes).toBe(15);
    expect(simulate(applyScenario(bracket(2), { extraCourts: 2 }), T0).events[0].longestWaitMinutes).toBe(0);
    // Rest pushes semis back: the final ends at 80 min
    expect(simulate(bracket(2, 10), T0).end).toBe(T0 + 80 * MIN);
    // Two more courts: every round plays at once
    expect(simulate(applyScenario(bracket(2), { extraCourts: 2 }), T0).end).toBe(T0 + 45 * MIN);
  });

  it("doesn't change the tournament it was given", () => {
    const s = bracket(2);
    const copy = JSON.stringify(s);
    simulate(applyScenario(s, { extraCourts: 1, restMinutes: 5, courtsOpen: { c1: false } }), T0);
    expect(JSON.stringify(s)).toBe(copy);
  });

  it("respects start times, and says why a bracket can't finish", () => {
    const s = bracket(2);
    const later = simulate(applyScenario(s, { events: { e1: { callFrom: T0 + 120 * MIN } } }), T0);
    expect(later.events[0].firstStart).toBe(T0 + 120 * MIN);
    expect(later.end).toBe(T0 + 180 * MIN);

    // Months away is still a plan, not a bracket that can't finish.
    const far = T0 + 90 * 24 * 60 * MIN;
    expect(simulate(applyScenario(s, { events: { e1: { callFrom: far } } }), T0).events[0]).toMatchObject({ firstStart: far, stuck: null });

    const paused = simulate(applyScenario(s, { events: { e1: { paused: true } } }), T0);
    expect(paused.events[0]).toMatchObject({ finish: null, stuck: "Open is paused by the director" });

    const blocked = simulate(applyScenario(s, { courtsOpen: { c2: false }, events: { e1: { courtIds: ["c2"] } } }), T0);
    expect(blocked.events[0].stuck).toMatch(/none of them are open/);
  });

  it("plans undrawn divisions, and a player in two of them can't be in both at once", () => {
    const s = emptyTournament({ id: "plan", name: "Plan", venue: "", dates: "", courts: 4 });
    const div = (id: string, first: string) => ({
      config: { id, name: id, startsAt: "", format: "se" as const, rules: ONE_GAME },
      teams: [[first], ["x" + id + "1"], ["x" + id + "2"], ["x" + id + "3"]],
    });
    const apart = simulate(addPlannedEvents(s, [div("A", "amy"), div("B", "bo")]), T0);
    const shared = simulate(addPlannedEvents(s, [div("A", "amy"), div("B", "amy")]), T0);
    expect(apart.end).toBe(T0 + 40 * MIN); // semis 0–15, 10 min rest, final 25–40
    expect(shared.end!).toBeGreaterThan(apart.end!);
    // Too few teams to plan: skipped
    expect(addPlannedEvents(s, [{ ...div("C", "c"), teams: [["c"]] }]).events).toHaveLength(0);
  });

  it("runs the demo tournament to the end from where it is", () => {
    const s = buildDemo(T0);
    const r = simulate(s, T0, DEFAULT_TIMING);
    expect(r.truncated).toBe(false);
    expect(r.end).toBeGreaterThan(T0);
    for (const e of r.events) if (!e.stuck) expect(e.finish === null || e.finish >= T0).toBe(true);
    // Matches already on court are shown as live, on the court they're on
    const live = r.courts.flatMap((c) => c.slots.filter((x) => x.live));
    expect(live.length).toBe(Object.keys(s.assignments).length);
  });
});
