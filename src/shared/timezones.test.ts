import { describe, expect, it } from "vitest";
import { fromWallClock, sameClock, timeZoneOf, TIME_ZONES, todayAt, wallClock, zoneAbbr, zoneForAddress } from "./timezones";

const at = (iso: string) => Date.parse(iso);

describe("time zones", () => {
  it("come from the address, including states with two", () => {
    const zone = (state: string, postalCode: string) => zoneForAddress({ state, postalCode });
    expect(zone("NY", "10001")).toBe("America/New_York");
    expect(zone("TX", "78701")).toBe("America/Chicago");
    expect(zone("TX", "79901-1234")).toBe("America/Denver"); // El Paso
    expect(zone("FL", "33101")).toBe("America/New_York");
    expect(zone("FL", "32501")).toBe("America/Chicago"); // Pensacola
    expect(zone("TN", "37902")).toBe("America/New_York"); // Knoxville
    expect(zone("AZ", "85001")).toBe("America/Phoenix");
    expect(zone("HI", "96815")).toBe("Pacific/Honolulu");
  });

  it("use the one saved on the tournament first", () => {
    const address = { street: "1 A", city: "Austin", state: "TX", postalCode: "78701" };
    expect(timeZoneOf({ address, timeZone: "America/Denver" })).toBe("America/Denver");
    expect(timeZoneOf({ address, timeZone: "Mars/Base" })).toBe("America/Chicago");
    expect(timeZoneOf({ address })).toBe("America/Chicago");
  });

  it("turn a typed time into the right moment, in winter and summer", () => {
    expect(fromWallClock("2026-12-05T09:00", "America/New_York")).toBe(at("2026-12-05T14:00:00Z"));
    expect(fromWallClock("2026-12-05T09:00", "America/Los_Angeles")).toBe(at("2026-12-05T17:00:00Z"));
    expect(fromWallClock("2026-07-04T09:00", "America/New_York")).toBe(at("2026-07-04T13:00:00Z"));
    expect(fromWallClock("2026-07-04T09:00", "America/Phoenix")).toBe(at("2026-07-04T16:00:00Z")); // no daylight saving
    expect(fromWallClock("", "America/New_York")).toBeNull();
  });

  it("read back what was typed on days the clocks change", () => {
    for (const [zone] of TIME_ZONES)
      for (const day of ["2026-03-08", "2026-11-01"])
        for (const time of ["00:00", "03:00", "08:00", "23:30"]) expect(wallClock(fromWallClock(`${day}T${time}`, zone)!, zone)).toBe(`${day}T${time}`);
  });

  it("keep the clock time when moved to another zone", () => {
    expect(sameClock(at("2026-12-05T15:00:00Z"), "America/Chicago", "America/Los_Angeles")).toBe(at("2026-12-05T17:00:00Z"));
  });

  it("know the day and the zone's short name", () => {
    const late = at("2026-12-06T06:30:00Z"); // 12:30 AM Sunday Central, 8:30 PM Saturday in Hawaii
    expect(todayAt("Pacific/Honolulu", late)).toBe("2026-12-05");
    expect(todayAt("America/New_York", at("2026-12-06T09:00:00Z"))).toBe("2026-12-06");
    expect(zoneAbbr(late, "America/Chicago")).toBe("CST");
    expect(zoneAbbr(at("2026-07-04T12:00:00Z"), "America/New_York")).toBe("EDT");
  });
});
