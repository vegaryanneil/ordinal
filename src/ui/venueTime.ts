import { useMemo } from "react";
import { formatCallFrom, startLabel } from "../engine/scheduler";
import type { TournamentState } from "../engine/types";
import { fromWallClock, timeZoneOf, wallClock, zoneAbbr, zoneName } from "../shared/timezones";
import { useStore } from "../store";

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Reads and shows a tournament's times on its own clock. Names the zone ("CST") when this device is on a different one. */
export function venueTime(s: Pick<TournamentState, "timeZone" | "address">) {
  const zone = timeZoneOf(s);
  const tag = (ms: number, text: string) => (wallClock(ms, zone) === wallClock(ms, deviceZone()) ? text : `${text} ${zoneAbbr(ms, zone)}`);
  return {
    zone,
    /** "Central Time" */
    name: zoneName(zone),
    /** "Sat 9:00 AM" */
    label: (ms: number) => tag(ms, startLabel(ms, zone)),
    /** "Sat, Dec 5, 9:00 AM" */
    long: (ms: number) => tag(ms, formatCallFrom(ms, zone)),
    /** "9:00 AM" */
    time: (ms: number) => tag(ms, new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone })),
    /** When a bracket starts; older ones may only have the text someone typed. */
    start: (b: { callFrom?: number | null; startsAt: string }) => (b.callFrom ? tag(b.callFrom, startLabel(b.callFrom, zone)) : b.startsAt),
    /** To and from <input type="datetime-local">. */
    toInput: (ms: number | null | undefined) => (ms ? wallClock(ms, zone) : ""),
    fromInput: (text: string) => (text ? fromWallClock(text, zone) : null),
  };
}

export function useVenueTime() {
  const { timeZone, address } = useStore().state;
  return useMemo(() => venueTime({ timeZone, address }), [timeZone, address]);
}
