import { beforeAll, describe, expect, it } from "vitest";
import { emptyTournament } from "../src/engine/tournament";
import { createUser } from "./auth";
import { openDb } from "./db";
import { createDivision, getSettings, updateDivision, updateSettings } from "./registration";
import { addDirector, applyAction, checkTournamentInput, createTournament, listTournaments, loadTournament } from "./tournaments";

const at = (iso: string) => Date.parse(iso);
const NOW = at("2026-12-01T18:00:00Z");
const NINE_CENTRAL = at("2026-12-05T15:00:00Z");
const NINE_PACIFIC = at("2026-12-05T17:00:00Z");
const RULES = { gamesToWin: 1 as const, pointsToWin: 11, winBy: 2 };
const AUSTIN = { street: "1 Test St", city: "Austin", state: "TX", postalCode: "78701" };
const SEATTLE = { street: "1 Test St", city: "Seattle", state: "WA", postalCode: "98101" };

const db = openDb(":memory:");
let td: { id: string; name: string; email: string };
const act = (id: string, action: unknown) => applyAction(db, id, td as never, action, NOW).state;
const divisionRow = (id: string) => db.prepare("SELECT call_from AS at, starts_at AS label FROM divisions WHERE id = ?").get(id);

function setUp(id: string, timeZone?: string) {
  createTournament(db, emptyTournament({ id, name: id, venue: "", address: AUSTIN, timeZone, dates: "", startDate: "2026-12-05", endDate: "2026-12-06", courts: 2 }));
  addDirector(db, id, td.id);
  act(id, { type: "createEvent", input: { name: "Open", startsAt: "Sat 3:00 PM", callFrom: NINE_CENTRAL, format: "se", rules: RULES, teams: [["Ann"], ["Ben"], ["Cy"], ["Di"]] } });
  updateSettings(db, id, { open: true, refundUntil: NINE_CENTRAL });
  return createDivision(db, id, { name: "Mixed 4.0", teamSize: 2, feeCents: 0, maxTeams: 8, startsAt: "", callFrom: NINE_CENTRAL, format: { format: "se", rules: RULES } });
}

beforeAll(async () => {
  td = await createUser(db, "td@example.test", "Dana", "test-password-1");
});

describe("a tournament's time zone", () => {
  it("labels times on the venue's clock, whatever the director's device sent", () => {
    const div = setUp("labels", "America/Chicago");
    expect(loadTournament(db, "labels")!.state.events[0].startsAt).toBe("Sat 9:00 AM");
    expect(divisionRow(div)).toEqual({ at: NINE_CENTRAL, label: "Sat 9:00 AM" });
    updateDivision(db, "labels", div, { callFrom: NINE_PACIFIC, startsAt: "Sat 9:00 AM" });
    expect(divisionRow(div)).toEqual({ at: NINE_PACIFIC, label: "Sat 11:00 AM" });
    updateDivision(db, "labels", div, { callFrom: null });
    expect(divisionRow(div)).toEqual({ at: null, label: "" });
  });

  it("moves with the address, and 9:00 stays 9:00", () => {
    const div = setUp("moves", "America/Chicago");
    const s = act("moves", { type: "updateTournament", input: { address: SEATTLE } });
    expect(s.timeZone).toBe("America/Los_Angeles");
    expect(s.events[0]).toMatchObject({ callFrom: NINE_PACIFIC, startsAt: "Sat 9:00 AM" });
    expect(divisionRow(div)).toEqual({ at: NINE_PACIFIC, label: "Sat 9:00 AM" });
    expect(getSettings(db, "moves").refundUntil).toBe(NINE_PACIFIC);
    expect(listTournaments(db, undefined).find((t) => t.id === "moves")!.timeZone).toBe("America/Los_Angeles");
  });

  it("can be picked by the director, and other edits leave it alone", () => {
    setUp("picked", "America/Chicago");
    expect(act("picked", { type: "updateTournament", input: { timeZone: "America/Denver" } }).events[0].callFrom).toBe(at("2026-12-05T16:00:00Z"));
    const s = act("picked", { type: "updateTournament", input: { name: "New name", address: AUSTIN, courts: 3 } });
    expect(s.timeZone).toBe("America/Denver");
    expect(s.events[0].callFrom).toBe(at("2026-12-05T16:00:00Z"));
    expect(() => checkTournamentInput({ timeZone: "Mars/Base" }, true)).toThrow(/time zone/);
  });

  it("doesn't delay a bracket that's already being played", () => {
    setUp("playing", "America/Chicago");
    const matchId = Object.keys(loadTournament(db, "playing")!.state.matches)[0];
    act("playing", { type: "assignCourt", matchId, courtId: "c1" });
    const s = act("playing", { type: "updateTournament", input: { timeZone: "America/Los_Angeles" } });
    expect(s.events[0]).toMatchObject({ callFrom: NINE_CENTRAL, startsAt: "Sat 7:00 AM" });
  });

  it("keeps the exact moment on tournaments from before zones were saved", () => {
    const div = setUp("older");
    const s = act("older", { type: "updateTournament", input: { timeZone: "America/New_York" } });
    expect(s.events[0]).toMatchObject({ callFrom: NINE_CENTRAL, startsAt: "Sat 10:00 AM" });
    expect(divisionRow(div)).toEqual({ at: NINE_CENTRAL, label: "Sat 10:00 AM" });
  });
});
