import { stateTimeZone, type Address } from "./address";
import { formatterFor, playDay } from "./dates";

// Every tournament has one time zone: where it's played. Times are typed,
// shown and scheduled in it, whatever zone the person's device or the server
// is on. It's worked out from the address, and the director can change it.

export const TIME_ZONES: [zone: string, name: string][] = [
  ["America/New_York", "Eastern Time"],
  ["America/Chicago", "Central Time"],
  ["America/Denver", "Mountain Time"],
  ["America/Phoenix", "Arizona Time"],
  ["America/Los_Angeles", "Pacific Time"],
  ["America/Anchorage", "Alaska Time"],
  ["Pacific/Honolulu", "Hawaii Time"],
  ["America/Puerto_Rico", "Atlantic Time"],
];
const NAMES = new Map(TIME_ZONES);

export const isTimeZone = (v: unknown): v is string => typeof v === "string" && NAMES.has(v);
export const zoneName = (zone: string) => NAMES.get(zone) ?? zone;

// Parts of split states that aren't on the state's main zone, by the start of
// the ZIP code. A few counties share a ZIP area with the other side, so the
// director can still change it.
const SPLIT: Record<string, [zone: string, zips: string[]]> = {
  FL: ["America/Chicago", ["324", "325"]],
  ID: ["America/Los_Angeles", ["835", "838"]],
  IN: ["America/Chicago", ["463", "464", "476", "477"]],
  KY: ["America/Chicago", ["420", "421", "422", "423", "424"]],
  ND: ["America/Denver", ["586"]],
  NE: ["America/Denver", ["693"]],
  OR: ["America/Denver", ["979"]],
  SD: ["America/Denver", ["577"]],
  TN: ["America/New_York", ["373", "374", "376", "377", "378", "379"]],
  TX: ["America/Denver", ["798", "799", "885"]],
};

/** The time zone an address is most likely on. */
export function zoneForAddress(a: Pick<Address, "state" | "postalCode"> | null | undefined): string {
  const split = a && SPLIT[a.state];
  return split && split[1].includes(a.postalCode.slice(0, 3)) ? split[0] : stateTimeZone(a?.state);
}

/** A tournament's time zone. Ones made before this was saved use their address. */
export const timeZoneOf = (s: { timeZone?: string; address?: Address | null }) => (isTimeZone(s.timeZone) ? s.timeZone : zoneForAddress(s.address));

/** Today (the day of play) at a tournament. */
export const todayAt = (zone: string, now = Date.now()) => playDay(now, zone);

/** What the clock says there: "2026-12-05T09:00", the format of <input type="datetime-local">. */
export function wallClock(ms: number, zone: string): string {
  const parts = formatterFor(zone, "clock").formatToParts(ms);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** The moment the clock there says this ("2026-12-05T09:00"). Null if it isn't a date and time. */
export function fromWallClock(text: string, zone: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return null;
  const asUtc = (t: string) => Date.parse(`${t}:00Z`);
  const want = asUtc(text.slice(0, 16));
  if (Number.isNaN(want)) return null;
  const offset = (ms: number) => asUtc(wallClock(ms, zone)) - ms;
  // The offset can differ on either side of a clock change, so work it out twice.
  return want - offset(want - offset(want));
}

/** The same clock time in another zone: 9:00 Central becomes 9:00 Pacific. */
export const sameClock = (ms: number, from: string, to: string) => fromWallClock(wallClock(ms, from), to) ?? ms;

/** "CST", "EDT". */
export const zoneAbbr = (ms: number, zone: string) => formatterFor(zone, "name").formatToParts(ms).find((p) => p.type === "timeZoneName")!.value;
