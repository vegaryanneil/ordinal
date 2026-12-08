import { describe, expect, it } from "vitest";
import { checkInReason, checkInWaits, missingCheckIns, resetCheckIns, setCheckedIn } from "./checkin";
import { dispatch } from "./scheduler";
import { addEvent, addPlayers, emptyTournament } from "./tournament";
import type { TournamentState } from "./types";

const NOW = Date.UTC(2026, 11, 6, 15);
const rules = { gamesToWin: 1 as const, pointsToWin: 11, winBy: 2 };

/** Two doubles matches (A: p1+p2 vs p3+p4, B: p5+p6 vs p7+p8) and one court. */
function setup(requireCheckIn = true): TournamentState {
  let s = emptyTournament({ id: "t", name: "T", venue: "", dates: "", courts: 1 });
  s = addPlayers(s, [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ id: `p${i}`, name: `Player ${i}` })));
  s = addEvent(s, { id: "a", name: "Mixed", startsAt: "", format: "se", rules }, [
    ["p1", "p2"],
    ["p3", "p4"],
  ]);
  s = addEvent(s, { id: "b", name: "Mens", startsAt: "", format: "se", rules }, [
    ["p5", "p6"],
    ["p7", "p8"],
  ]);
  return { ...s, settings: { ...s.settings, requireCheckIn } };
}

describe("check-in", () => {
  it("skips a match whose players haven't checked in and gives the court to the next one", () => {
    let s = setup();
    s = setCheckedIn(s, ["p5", "p6", "p7", "p8"], true, NOW);
    const d = dispatch(s, NOW);
    expect(d.assigned.map((a) => a.matchId)).toEqual(["b-m1"]);
    expect(d.held).toEqual([{ matchId: "a-m1", reason: "Player 1 and 3 others haven't checked in" }]);
  });

  it("calls the match once everyone is in", () => {
    let s = setCheckedIn(setup(), ["p1", "p2", "p3"], true, NOW);
    expect(dispatch(s, NOW).held.find((h) => h.matchId === "a-m1")?.reason).toBe("Player 4 hasn't checked in");
    s = setCheckedIn(s, ["p4"], true, NOW);
    expect(dispatch(s, NOW).assigned.map((a) => a.matchId)).toContain("a-m1");
  });

  it("changes nothing when check-in isn't required", () => {
    const s = setup(false);
    expect(missingCheckIns(s, ["p1"])).toEqual([]);
    expect(checkInWaits(s, NOW)).toEqual([]);
    expect(dispatch(s, NOW).assigned).toHaveLength(1);
  });

  it("lists ready matches waiting on check-in, but not ones paused or not started", () => {
    let s = setCheckedIn(setup(), ["p1", "p2", "p3", "p4", "p5", "p6", "p7"], true, NOW);
    expect(checkInWaits(s, NOW)).toEqual([{ matchId: "b-m1", playerIds: ["p8"] }]);
    s = { ...s, events: s.events.map((e) => (e.id === "b" ? { ...e, paused: true } : e)) };
    expect(checkInWaits(s, NOW)).toEqual([]);
  });

  it("counts a player on another court as here, and doesn't chase their match yet", () => {
    // p1 also plays singles (match s-m1), which is on court.
    let s = addEvent(setup(), { id: "s", name: "Singles", startsAt: "", format: "se", rules }, [["p1"], ["p5"]]);
    s = setCheckedIn(s, ["p5"], true, NOW);
    s = { ...s, assignments: { "s-m1": { matchId: "s-m1", courtId: s.courts[0].id, calledAt: NOW } } };
    expect(checkInWaits(s, NOW).map((w) => w.matchId)).not.toContain("a-m1");
    expect(dispatch(s, NOW).held.find((h) => h.matchId === "a-m1")?.reason).toBe("Player 1 is playing #1 in another event");
  });

  it("records the time, undoes, and resets", () => {
    let s = setCheckedIn(setup(), ["p1", "nobody"], true, NOW);
    expect(s.players.p1.checkedInAt).toBe(NOW);
    expect(setCheckedIn(s, ["p1"], true, NOW + 5)).toBe(s); // already in: unchanged
    s = setCheckedIn(s, ["p1"], false, NOW);
    expect(s.players.p1.checkedInAt).toBeUndefined();
    s = resetCheckIns(setCheckedIn(s, ["p1", "p2"], true, NOW));
    expect(Object.values(s.players).some((p) => p.checkedInAt)).toBe(false);
    expect(checkInReason(s, ["p1", "p2"])).toBe("Player 1 and Player 2 haven't checked in");
  });
});
