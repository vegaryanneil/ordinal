import { describe, expect, it } from "vitest";
import type { TournamentSummary } from "./api";
import { formatDateRange, parseDateText, timingOf } from "./dates";
import { myTournamentSections, sectionTournaments } from "./sections";

const T = (id: string, startDate: string | null, endDate: string | null, mine: Partial<TournamentSummary> = {}): TournamentSummary => ({
  id,
  name: id,
  venue: "",
  address: null,
  timeZone: "America/Chicago",
  flyer: null,
  dates: "",
  startDate,
  endDate,
  entered: false,
  courts: 1,
  brackets: 0,
  players: 0,
  bracketSignups: [],
  role: null,
  club: null,
  registrationOpen: false,
  isDemo: false,
  createdAt: 0,
  ...mine,
});

describe("tournament dates", () => {
  it("is completed only after the last day", () => {
    expect(timingOf("2026-12-05", "2026-12-07", "2026-12-07")).toBe("in_progress");
    expect(timingOf("2026-12-05", "2026-12-07", "2026-12-08")).toBe("completed");
    expect(timingOf("2026-12-05", "2026-12-07", "2026-12-04")).toBe("upcoming");
    expect(timingOf(null, null, "2026-12-04")).toBe("unscheduled");
  });

  it("reads old free-text dates", () => {
    expect(parseDateText("Dec 5 – 7", 2026)).toEqual({ start: "2026-12-05", end: "2026-12-07" });
    expect(parseDateText("Apr 12-13, 2025", 2026)).toEqual({ start: "2025-04-12", end: "2025-04-13" });
    expect(parseDateText("Dec 30 – Jan 2", 2027)).toEqual({ start: "2026-12-30", end: "2027-01-02" });
    expect(parseDateText("May 3", 2026)).toEqual({ start: "2026-05-03", end: "2026-05-03" });
    expect(parseDateText("next weekend", 2026)).toBeNull();
    expect(parseDateText("Feb 30", 2026)).toBeNull();
  });

  it("formats ranges", () => {
    expect(formatDateRange("2026-12-05", "2026-12-07")).toBe("Dec 5 – 7, 2026");
    expect(formatDateRange("2026-11-29", "2026-12-01")).toBe("Nov 29 – Dec 1, 2026");
    expect(formatDateRange("2026-12-30", "2027-01-02")).toBe("Dec 30, 2026 – Jan 2, 2027");
    expect(formatDateRange("2026-04-12")).toBe("Apr 12, 2026");
  });
});

describe("tournament list sections", () => {
  const today = "2026-12-07";
  const list = [
    T("my-later", "2027-01-10", "2027-01-11", { entered: true }),
    T("my-now", "2026-12-06", "2026-12-08", { entered: true }),
    T("my-old", "2026-03-01", "2026-03-02", { entered: true }),
    T("my-recent", "2026-11-01", "2026-11-02", { role: "player" }),
    T("ran-it", "2026-11-20", "2026-11-21", { role: "director" }),
    T("open-soon", "2026-12-20", "2026-12-21"),
    T("open-now", "2026-12-07", "2026-12-07"),
    T("open-now-long", "2026-12-01", "2026-12-09"),
    T("no-date", null, null),
    T("old", "2026-06-01", "2026-06-02"),
  ];
  const keys = (l: TournamentSummary[], day = today) => sectionTournaments(l, day).map((x) => [x.key, x.items.map((i) => i.t.id)]);

  it("sorts by date first: on now (yours, then everyone's), completed ones you played, upcoming, then past", () => {
    expect(keys(list)).toEqual([
      ["active", ["my-now"]],
      ["playing", ["open-now-long", "open-now"]],
      ["completed", ["my-recent", "my-old"]],
      ["upcoming", ["open-soon", "my-later", "no-date"]],
      ["past", ["ran-it", "old"]],
    ]);
    expect(sectionTournaments(list, today).map((s) => s.title)).toEqual([
      "Your active tournaments",
      "Playing right now",
      "Completed tournaments",
      "Upcoming tournaments",
      "Past tournaments",
    ]);
  });

  it("lists every tournament exactly once, whatever the day", () => {
    for (const day of ["2026-01-01", "2026-03-01", "2026-12-07", "2026-12-08", "2027-01-11", "2028-01-01"]) {
      const ids = sectionTournaments(list, day).flatMap((s) => s.items.map((i) => i.t.id));
      expect(ids.sort()).toEqual(list.map((t) => t.id).sort());
    }
  });

  it("a tournament you registered for is upcoming until its first day, then active, then completed", () => {
    const mine = [T("new-year", "2027-01-15", "2027-01-17", { entered: true })];
    expect(keys(mine, "2026-12-07")).toEqual([["upcoming", ["new-year"]]]);
    expect(keys(mine, "2027-01-15")).toEqual([["active", ["new-year"]]]);
    expect(keys(mine, "2027-01-17")).toEqual([["active", ["new-year"]]]);
    expect(keys(mine, "2027-01-18")).toEqual([["completed", ["new-year"]]]);
  });

  it("one you only directed is active while it runs, then goes to Past tournaments", () => {
    const ran = [T("new-year", "2027-01-15", "2027-01-17", { role: "director" })];
    expect(keys(ran, "2027-01-16")).toEqual([["active", ["new-year"]]]);
    expect(keys(ran, "2027-01-18")).toEqual([["past", ["new-year"]]]);
  });

  it("a tournament running today that you're not in shows under Playing right now", () => {
    // e.g. a site owner looking at the demo: no role there, not registered
    const demo = [T("winter-smash", "2026-12-05", "2026-12-07", { registrationOpen: true })];
    expect(keys(demo)).toEqual([["playing", ["winter-smash"]]]);
    expect(keys(demo, "2026-12-08")).toEqual([["past", ["winter-smash"]]]);
  });

  it("drops empty sections (signed out: nothing is yours)", () => {
    const s = sectionTournaments([T("a", "2026-12-20", "2026-12-20")], today);
    expect(s.map((x) => x.key)).toEqual(["upcoming"]);
  });
});

describe("My tournaments", () => {
  it("keeps only tournaments you're in, run or follow, grouped by when", () => {
    const today = "2026-12-07";
    const list = [
      T("registered-later", "2027-01-10", "2027-01-11", { entered: true }),
      T("followed-now", "2026-12-06", "2026-12-08"),
      T("ran-it", "2026-11-20", "2026-11-21", { role: "director" }),
      T("played-older", "2026-03-01", "2026-03-02", { role: "player" }),
      T("strangers-now", "2026-12-07", "2026-12-07"),
      T("strangers-later", "2027-02-01", "2027-02-01"),
    ];
    const s = myTournamentSections(list, new Set(["followed-now"]), today);
    expect(s.map((x) => [x.key, x.items.map((i) => i.t.id)])).toEqual([
      ["now", ["followed-now"]],
      ["upcoming", ["registered-later"]],
      ["past", ["ran-it", "played-older"]],
    ]);
    expect(myTournamentSections(list, new Set(), today).flatMap((x) => x.items.map((i) => i.t.id))).not.toContain("strangers-now");
  });
});
