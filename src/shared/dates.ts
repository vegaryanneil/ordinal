// Tournament dates are calendar days ("YYYY-MM-DD"), with no time zone: a
// tournament on Dec 5 is on Dec 5 wherever you look at it from.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Today's date where the viewer is. */
export function todayIso(now = new Date()) {
  return iso(now.getFullYear(), now.getMonth(), now.getDate());
}

/** "Dec 5 – 7, 2026", "Dec 30, 2026 – Jan 2, 2027", "Apr 12, 2026". */
export function formatDateRange(start: string, end: string = start): string {
  const [ys, ms, ds] = start.split("-").map(Number);
  const [ye, me, de] = end.split("-").map(Number);
  const s = `${MONTHS[ms - 1]} ${ds}`;
  if (start === end) return `${s}, ${ys}`;
  if (ys !== ye) return `${s}, ${ys} – ${MONTHS[me - 1]} ${de}, ${ye}`;
  if (ms !== me) return `${s} – ${MONTHS[me - 1]} ${de}, ${ys}`;
  return `${s} – ${de}, ${ys}`;
}

/**
 * Best guess at the days in free-text dates from before tournaments had real
 * ones: "Dec 5 – 7", "Apr 12-13, 2026", "Dec 30 – Jan 2", "May 3". The year
 * comes from the text, or else `year`. Returns null if it can't tell.
 */
export function parseDateText(text: string, year: number): { start: string; end: string } | null {
  const m = /^\s*([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?\s*(?:[-–—]|to)?\s*(?:([A-Za-z]{3})[a-z]*\.?\s+)?(\d{1,2})?(?:,?\s*(\d{4}))?\s*$/.exec(text);
  if (!m) return null;
  const mon = (s: string) => MONTHS.findIndex((x) => x.toLowerCase() === s.toLowerCase());
  const m1 = mon(m[1]);
  const m2 = m[4] ? mon(m[4]) : m1;
  if (m1 < 0 || m2 < 0) return null;
  const y2 = Number(m[6] ?? m[3] ?? year);
  const y1 = Number(m[3] ?? (m2 < m1 ? y2 - 1 : y2));
  const start = iso(y1, m1, Number(m[2]));
  const end = iso(y2, m2, Number(m[5] ?? m[2]));
  if (!isIsoDate(start) || !isIsoDate(end) || end < start) return null;
  return { start, end };
}

export type TournamentTiming = "upcoming" | "in_progress" | "completed" | "unscheduled";

export function timingOf(startDate: string | null, endDate: string | null, today = todayIso()): TournamentTiming {
  if (!startDate) return "unscheduled";
  if ((endDate ?? startDate) < today) return "completed";
  if (startDate <= today) return "in_progress";
  return "upcoming";
}
