import { describe, expect, it } from "vitest";
import { buildDemo } from "../demo";
import { setEventSchedule, unassignCourt } from "./actions";
import { placeOnCourt } from "./courts";
import { Resolver } from "./resolve";
import { busyPlayers, courtBlockLabel, dispatch, estimateWaits, eventCourtIds, playersOf } from "./scheduler";
import type { TournamentState } from "./types";

const NOW = Date.UTC(2026, 11, 6, 15);

/** The demo tournament, with its matches on court and a free court if there is one. */
function setup() {
  const s: TournamentState = buildDemo(NOW);
  const called = Object.values(s.assignments).map((a) => a.matchId);
  const emptyCourt = s.courts.find((c) => c.available && !Object.values(s.assignments).some((a) => a.courtId === c.id));
  return { s, called, emptyCourt };
}
const courtOf = (s: TournamentState, matchId: string) => s.assignments[matchId]?.courtId;

describe("court board: placeOnCourt", () => {
  it("moves a match on court to a free court, keeping when it was called", () => {
    const { s, called, emptyCourt } = setup();
    expect(called.length).toBeGreaterThan(1);
    if (!emptyCourt) throw new Error("demo should have a free court");
    const m = called[0];
    const res = placeOnCourt(s, m, emptyCourt.id, NOW + 60_000);
    if (!res.ok) throw new Error(res.error);
    expect(courtOf(res.state, m)).toBe(emptyCourt.id);
    expect(res.state.assignments[m].calledAt).toBe(s.assignments[m].calledAt);
    expect(Object.values(res.state.assignments).filter((a) => a.courtId === s.assignments[m].courtId)).toHaveLength(0);
  });

  it("swaps two matches that are both on courts", () => {
    const { s, called } = setup();
    const [a, b] = called;
    const res = placeOnCourt(s, a, courtOf(s, b)!, NOW);
    if (!res.ok) throw new Error(res.error);
    expect(courtOf(res.state, a)).toBe(courtOf(s, b));
    expect(courtOf(res.state, b)).toBe(courtOf(s, a));
    expect(res.message).toMatch(/^Swapped/);
  });

  it("calls a queued match onto a busy court and sends that court's match back to the queue", () => {
    const { s: start, called } = setup();
    // Take one match off its court so it's waiting in the queue.
    const queued = called[1];
    const s = unassignCourt(start, queued);
    const target = courtOf(s, called[0])!;
    const res = placeOnCourt(s, queued, target, NOW);
    if (!res.ok) throw new Error(res.error);
    expect(courtOf(res.state, queued)).toBe(target);
    expect(res.state.assignments[queued].calledAt).toBe(NOW);
    expect(res.state.assignments[called[0]]).toBeUndefined();
    expect(res.message).toMatch(/back to the queue/);
  });

  it("won't put a player on two courts at once", () => {
    const { s, called } = setup();
    const r = new Resolver(s);
    const busy = busyPlayers(s, r);
    // A ready match sharing a player with a match on court.
    const clash = r.allMatches().find((v) => v.status === "ready" && playersOf(s, v).some((p) => busy.has(p)));
    if (!clash) return; // nothing to check in this demo snapshot
    const blocking = busy.get(playersOf(s, clash).find((p) => busy.has(p))!)!;
    const elsewhere = s.courts.find((c) => c.available && c.id !== courtOf(s, blocking))!;
    const res = placeOnCourt(s, clash.def.id, elsewhere.id, NOW);
    // Allowed only if it replaces the blocking match itself.
    if (Object.values(s.assignments).some((a) => a.courtId === elsewhere.id && a.matchId === blocking)) expect(res.ok).toBe(true);
    else expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/already playing/) });
    void called;
  });

  it("refuses closed courts, unknown courts and matches that can't be played yet", () => {
    const { s, called } = setup();
    const closed = { ...s, courts: s.courts.map((c, i) => (i === 0 ? { ...c, available: false } : c)) };
    expect(placeOnCourt(closed, called[0], closed.courts[0].id, NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/closed/) });
    expect(placeOnCourt(s, called[0], "nope", NOW)).toMatchObject({ ok: false });
    const waiting = new Resolver(s).allMatches().find((v) => v.status === "waiting" || v.status === "final")!;
    expect(placeOnCourt(s, waiting.def.id, s.courts[1].id, NOW).ok).toBe(false);
  });
});

describe("court blocks: brackets that only use some courts", () => {
  /** The demo with every court free, so the dispatcher starts from scratch. */
  const fresh = () => ({ ...buildDemo(NOW), assignments: {} });
  const block = (s: TournamentState, eventId: string, courtIds: string[] | null) => {
    const res = setEventSchedule(s, eventId, { courtIds });
    if (!res.ok) throw new Error(res.error);
    return res.state;
  };
  const courtsUsedBy = (s: TournamentState, eventId: string) =>
    new Set(Object.values(s.assignments).filter((a) => s.matches[a.matchId].eventId === eventId).map((a) => a.courtId));

  it("labels blocks in plain words", () => {
    const s = fresh();
    expect(courtBlockLabel(s, ["c1", "c2", "c3", "c4"])).toBe("Courts 1–4");
    expect(courtBlockLabel(s, ["c1", "c2", "c3", "c6"])).toBe("Courts 1–3, 6");
    expect(courtBlockLabel(s, ["c5", "c6"])).toBe("Courts 5, 6");
    expect(courtBlockLabel(s, ["c7"])).toBe("Court 7");
    expect(courtBlockLabel(s, null)).toBe("Any court");
  });

  it("stores a block in court order, and every court (or none) means no block", () => {
    let s = block(fresh(), "md40", ["c4", "c2", "c2"]);
    expect(s.events.find((e) => e.id === "md40")!.courtIds).toEqual(["c2", "c4"]);
    s = block(s, "md40", s.courts.map((c) => c.id));
    expect(s.events.find((e) => e.id === "md40")!.courtIds).toBeUndefined();
    s = block(s, "md40", null);
    expect(eventCourtIds(s, "md40")).toBeNull();
    expect(setEventSchedule(s, "md40", { courtIds: ["nope"] }).ok).toBe(false);
  });

  it("the dispatcher only calls a blocked bracket to its courts", () => {
    const s = block(fresh(), "md40", ["c1", "c2"]);
    const d = dispatch(s, NOW);
    const used = courtsUsedBy(d.state, "md40");
    expect(used.size).toBeGreaterThan(0);
    for (const c of used) expect(["c1", "c2"]).toContain(c);
    // The rest of its ready matches wait for those courts, and say so.
    expect(d.held.some((h) => d.state.matches[h.matchId].eventId === "md40" && /Courts 1, 2/.test(h.reason))).toBe(true);
  });

  it("unblocked brackets leave blocked courts for the brackets that need them", () => {
    const s = block(fresh(), "md40", ["c1", "c2", "c3", "c4"]);
    const d = dispatch(s, NOW);
    // Men's 4.0 gets all four of its courts even though other brackets come first in some rounds.
    expect(courtsUsedBy(d.state, "md40").size).toBe(Math.min(4, new Resolver(s).allMatches().filter((v) => v.def.eventId === "md40" && v.status === "ready").length));
  });

  it("says when none of a bracket's courts are open", () => {
    let s = block(fresh(), "md40", ["c1"]);
    s = { ...s, courts: s.courts.map((c) => (c.id === "c1" ? { ...c, available: false } : c)) };
    const d = dispatch(s, NOW);
    expect(courtsUsedBy(d.state, "md40").size).toBe(0);
    expect(d.held.find((h) => d.state.matches[h.matchId].eventId === "md40")?.reason).toMatch(/none of them are open/);
    // and gives no wait estimate for it
    const md = new Resolver(s).allMatches().filter((v) => v.def.eventId === "md40" && v.status === "ready");
    const waits = estimateWaits(s, 20, NOW);
    for (const v of md) expect(waits.has(v.def.id)).toBe(false);
  });

  it("a director can still place a match outside its block by hand, with a note", () => {
    const s = block(buildDemo(NOW), "md40", ["c1", "c2", "c3"]);
    const res = placeOnCourt(s, "md40-m9", "c6", NOW);
    if (!res.ok) throw new Error(res.error);
    expect(res.message).toMatch(/outside Men's Doubles 4.0's Courts 1–3/);
  });
});
