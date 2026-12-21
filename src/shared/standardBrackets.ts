// The standard brackets every new tournament starts with, the way most pickleball
// tournament sites lay out their events: five events (men's, women's and mixed
// doubles; men's and women's singles), each at skill levels 2.5 to 5.0+, for
// open age and 50+. Directors remove the ones they don't want.
//
// Skill: a level takes players rated up to a quarter point above it (a 3.62 plays
// 3.5), and anyone may play up. Players without a rating can enter any level; the
// director sees who's unrated. 5.0+ has no upper limit.

import type { Eligibility } from "./eligibility";

export interface StandardEvent {
  id: "md" | "wd" | "xd" | "ms" | "ws";
  name: string;
  teamSize: 1 | 2;
}

export const STANDARD_EVENTS: StandardEvent[] = [
  { id: "md", name: "Men's Doubles", teamSize: 2 },
  { id: "wd", name: "Women's Doubles", teamSize: 2 },
  { id: "xd", name: "Mixed Doubles", teamSize: 2 },
  { id: "ms", name: "Men's Singles", teamSize: 1 },
  { id: "ws", name: "Women's Singles", teamSize: 1 },
];

export const STANDARD_LEVELS = ["2.5", "3.0", "3.5", "4.0", "4.5", "5.0+"] as const;
export type StandardLevel = (typeof STANDARD_LEVELS)[number];

export const STANDARD_AGES = [
  { id: "open", label: "Open age", suffix: "", minAge: null },
  { id: "50", label: "50+", suffix: " 50+", minAge: 50 },
] as const;
export type StandardAge = (typeof STANDARD_AGES)[number]["id"];

export interface StandardBracket {
  /** e.g. "md-3.5-open": stable, for picking brackets to add back. */
  key: string;
  event: StandardEvent;
  level: StandardLevel;
  age: StandardAge;
  /** e.g. "Men's Doubles 3.5" or "Mixed Doubles 4.0 50+" */
  name: string;
  teamSize: 1 | 2;
  eligibility: Eligibility;
}

export function standardBracket(event: StandardEvent, level: StandardLevel, age: (typeof STANDARD_AGES)[number]): StandardBracket {
  const plus = level.endsWith("+");
  const n = parseFloat(level);
  return {
    key: `${event.id}-${level}-${age.id}`,
    event,
    level,
    age: age.id,
    name: `${event.name} ${level}${age.suffix}`,
    teamSize: event.teamSize,
    eligibility: {
      skill: { source: "either", min: null, max: plus ? null : n + 0.249, allowUnrated: true },
      age: age.minAge ? { min: age.minAge, max: null } : null,
      gender: event.id === "xd" ? "mixed" : event.id === "md" || event.id === "ms" ? "men" : "women",
    },
  };
}

/** All of them, grouped by event, then age, then level: the order they're created in. */
export const STANDARD_BRACKETS: StandardBracket[] = STANDARD_EVENTS.flatMap((e) =>
  STANDARD_AGES.flatMap((a) => STANDARD_LEVELS.map((l) => standardBracket(e, l, a))),
);

const BY_NAME = new Map(STANDARD_BRACKETS.map((b) => [b.name.toLowerCase(), b]));

/** The standard bracket a division is, going by its name (so a renamed one counts as custom). */
export const standardByName = (name: string): StandardBracket | undefined => BY_NAME.get(name.trim().toLowerCase());

/** Which event a division belongs to, for grouping: its standard event, or the event its name starts with. */
export function eventGroupOf(name: string): StandardEvent | null {
  const lower = name.trim().toLowerCase();
  return STANDARD_EVENTS.find((e) => lower.startsWith(e.name.toLowerCase())) ?? null;
}
