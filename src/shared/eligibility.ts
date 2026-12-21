// Division eligibility: skill and age limits, checked when a player registers
// or accepts a partner invite. Shared by the server (which enforces it) and the
// app (which explains it). Pure functions, no I/O.
//
// Skill: each player's rating must be within [min, max]. The rating is their
// ORS, their DUPR, or "either": the higher of the two they have, so a player
// can't pick the lower one to get into an easier division. Doubles divisions
// may also cap the team's combined rating (e.g. 7.0 for a 3.5 + 3.5 team).
// Players with no rating get in only if the director allows unrated players.
//
// Age: each player's age on the first day of the tournament (or today, if the
// tournament has no start date) must be within [min, max].
//
// Gender: never blocks anyone. A men's or women's division is labeled as such,
// and a player whose account says otherwise sees a friendly heads-up and
// confirms before registering, so nobody is turned away for who they are.
// Players who chose "prefer not to say" (or never chose) see no heads-up.

/** What a player said at sign-up or on their Account page. Null = prefer not to say. */
export type Gender = "male" | "female";
export const GENDERS: Gender[] = ["male", "female"];
export const GENDER_LABELS: Record<Gender, string> = { male: "Male", female: "Female" };

/** Who a division is for. Open (no rule) = anyone. */
export type DivisionGender = "men" | "women" | "mixed";
export const DIVISION_GENDER_LABELS: Record<DivisionGender, string> = { men: "Men's", women: "Women's", mixed: "Mixed" };

/** Reads who a division is for from its name ("Women's Doubles 3.5" → women), for divisions made before the rule existed. */
export function divisionGenderFromName(name: string): DivisionGender | null {
  const n = name.toLowerCase();
  if (/\bmixed\b/.test(n)) return "mixed";
  if (/\bwom[ae]n'?s?\b|\bladies\b|\bgirls'?\b/.test(n)) return "women";
  if (/\bm[ae]n'?s?\b|\bboys'?\b/.test(n)) return "men";
  return null;
}

/** Does a division for `dg` match what a player who said `g` put on their account? (Only used for a heads-up, never to block.) */
export const genderFits = (dg: DivisionGender | null | undefined, g: Gender | null | undefined) =>
  !dg || dg === "mixed" || !g || (dg === "men" ? g === "male" : g === "female");

export type RatingSource = "ors" | "dupr" | "either";

export interface SkillRule {
  source: RatingSource;
  min?: number | null;
  max?: number | null;
  /** Doubles only: highest combined rating for the team. */
  teamMax?: number | null;
  /** Players with no rating from `source` may register. */
  allowUnrated?: boolean;
}

export interface AgeRule {
  min?: number | null;
  max?: number | null;
}

export interface Eligibility {
  skill?: SkillRule | null;
  age?: AgeRule | null;
  /** Men's, women's or mixed; none = open to anyone. */
  gender?: DivisionGender | null;
}

/** What we know about one player when checking. */
export interface PlayerFacts {
  name: string;
  /** ORS for the division's kind (doubles or singles). */
  ors: number | null;
  /** Self-reported DUPR for the division's kind. */
  dupr: number | null;
  /** "YYYY-MM-DD" */
  birthDate: string | null;
  /** Null = prefer not to say. */
  gender?: Gender | null;
}

export const SOURCE_LABELS: Record<RatingSource, string> = { ors: "ORS", dupr: "DUPR", either: "ORS or DUPR" };

const fmt = (n: number) => n.toFixed(n * 10 === Math.round(n * 10) ? 1 : n * 100 === Math.round(n * 100) ? 2 : 3);

/** The rating a rule uses for this player, or null if they have none. */
export function ratingFor(rule: SkillRule, p: PlayerFacts): number | null {
  if (rule.source === "ors") return p.ors;
  if (rule.source === "dupr") return p.dupr;
  const known = [p.ors, p.dupr].filter((r): r is number => r !== null);
  return known.length ? Math.max(...known) : null;
}

/** Whole years old on `asOf` ("YYYY-MM-DD"). */
export function ageOn(birthDate: string, asOf: string): number {
  const [by, bm, bd] = birthDate.split("-").map(Number);
  const [y, m, d] = asOf.split("-").map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

export const todayIso = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Is there any rule at all? */
export const hasRules = (e: Eligibility | null | undefined): e is Eligibility => !!(e && (isSkillSet(e.skill) || isAgeSet(e.age) || !!e.gender));
const isSkillSet = (s: SkillRule | null | undefined): s is SkillRule => !!s && (s.min != null || s.max != null || s.teamMax != null);
const isAgeSet = (a: AgeRule | null | undefined): a is AgeRule => !!a && (a.min != null || a.max != null);

/**
 * Why this player can't play in the division, or null if they can.
 * Messages speak to the player ("Your …") when `you` is set.
 */
export function playerProblem(rules: Eligibility | null | undefined, p: PlayerFacts, asOf: string, you = false): string | null {
  if (!hasRules(rules)) return null;
  const who = you ? "Your" : `${p.name}'s`;
  const skill = rules.skill;
  if (isSkillSet(skill) && (skill.min != null || skill.max != null)) {
    const r = ratingFor(skill, p);
    const src = SOURCE_LABELS[skill.source];
    if (r === null) {
      if (!skill.allowUnrated) {
        const an = skill.source === "dupr" ? "a" : "an";
        return you
          ? `This division needs ${an} ${src} rating${skill.source !== "ors" ? ". Add your DUPR on your Account page" : ""}.`
          : `${p.name} needs ${an} ${src} rating for this division.`;
      }
    } else {
      if (skill.min != null && r < skill.min) return `${who} ${src === "ORS or DUPR" ? "rating" : src} ${fmt(r)} is below this division's minimum of ${fmt(skill.min)}.`;
      if (skill.max != null && r > skill.max) return `${who} ${src === "ORS or DUPR" ? "rating" : src} ${fmt(r)} is above this division's limit of ${fmt(skill.max)}.`;
    }
  }
  const age = rules.age;
  if (isAgeSet(age)) {
    if (!p.birthDate) return you ? "This division has an age limit. Add your date of birth on your Account page first." : `${p.name} hasn't added a date of birth, and this division has an age limit.`;
    const a = ageOn(p.birthDate, asOf);
    if (age.min != null && a < age.min) return `${you ? "You" : p.name} must be at least ${age.min} to play this division.`;
    if (age.max != null && a > age.max) return `${you ? "You" : p.name} must be ${age.max} or younger to play this division.`;
  }
  return null;
}

/**
 * A heads-up (not a block) when a player signs up for a men's or women's
 * division that doesn't match the gender on their account. Null = nothing to say.
 */
export function genderNote(dg: DivisionGender | null | undefined, g: Gender | null | undefined): string | null {
  if (genderFits(dg, g)) return null;
  const kind = dg === "men" ? "men's" : "women's";
  return `Heads up: this is a ${kind} division, and your account says ${g === "male" ? "male" : "female"}. Everyone is welcome to register. Just make sure this is the division you meant.`;
}

/** Team-level problem (combined rating), once every player is known. */
export function teamProblem(rules: Eligibility | null | undefined, players: PlayerFacts[]): string | null {
  const skill = rules?.skill;
  if (!skill || skill.teamMax == null || players.length < 2) return null;
  const rs = players.map((p) => ratingFor(skill, p));
  if (rs.some((r) => r === null)) return null; // unrated players were already let in (or not) one by one
  const total = (rs as number[]).reduce((a, b) => a + b, 0);
  return total > skill.teamMax + 1e-9 ? `Your team's combined rating ${fmt(total)} is above this division's limit of ${fmt(skill.teamMax)}.` : null;
}

/** Plain-language lines for a division card, e.g. ["3.0–3.5 (ORS or DUPR)", "Ages 50+"]. */
export function describeRules(rules: Eligibility | null | undefined): string[] {
  if (!hasRules(rules)) return [];
  const out: string[] = [];
  if (rules.gender === "men") out.push("Men's division");
  else if (rules.gender === "women") out.push("Women's division");
  else if (rules.gender === "mixed") out.push("Mixed division");
  const s = rules.skill;
  if (isSkillSet(s)) {
    const src = SOURCE_LABELS[s.source];
    if (s.min != null && s.max != null) out.push(`Rated ${fmt(s.min)}–${fmt(s.max)} (${src})`);
    else if (s.min != null) out.push(`Rated ${fmt(s.min)}+ (${src})`);
    else if (s.max != null) out.push(`Rated up to ${fmt(s.max)} (${src})`);
    if (s.teamMax != null) out.push(`Team total up to ${fmt(s.teamMax)}`);
    if ((s.min != null || s.max != null) && s.allowUnrated) out.push("Unrated players welcome");
  }
  const a = rules.age;
  if (isAgeSet(a)) {
    if (a.min != null && a.max != null) out.push(`Ages ${a.min}–${a.max}`);
    else if (a.min != null) out.push(`Ages ${a.min}+`);
    else if (a.max != null) out.push(`Ages ${a.max} and under`);
  }
  return out;
}

/** Validates a director's input; returns clean rules (null = no rules) or throws an Error with a message. */
export function checkEligibility(raw: unknown, teamSize: number): Eligibility | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object") throw new Error("Invalid eligibility rules.");
  const i = raw as { skill?: Partial<SkillRule> | null; age?: Partial<AgeRule> | null; gender?: unknown };
  if (i.gender != null && i.gender !== "" && !["men", "women", "mixed"].includes(i.gender as string)) throw new Error("Choose men's, women's, mixed or open.");
  const gender = i.gender ? (i.gender as DivisionGender) : null;
  const num = (v: unknown, lo: number, hi: number, label: string): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${label} must be between ${lo} and ${hi}.`);
    return Math.round(n * 1000) / 1000;
  };
  let skill: SkillRule | null = null;
  if (i.skill) {
    const source = i.skill.source ?? "either";
    if (!["ors", "dupr", "either"].includes(source)) throw new Error("Rating must be ORS, DUPR or either.");
    const min = num(i.skill.min, 2, 8, "Minimum rating");
    const max = num(i.skill.max, 2, 8, "Maximum rating");
    const teamMax = teamSize === 2 ? num(i.skill.teamMax, 4, 16, "Team rating limit") : null;
    if (min !== null && max !== null && min > max) throw new Error("The minimum rating is above the maximum.");
    if (min !== null || max !== null || teamMax !== null) skill = { source: source as RatingSource, min, max, teamMax, allowUnrated: !!i.skill.allowUnrated };
  }
  let age: AgeRule | null = null;
  if (i.age) {
    const min = num(i.age.min, 5, 110, "Minimum age");
    const max = num(i.age.max, 5, 110, "Maximum age");
    if (min !== null && max !== null && min > max) throw new Error("The minimum age is above the maximum.");
    if (min !== null || max !== null) age = { min: min === null ? null : Math.floor(min), max: max === null ? null : Math.floor(max) };
  }
  return skill || age || gender ? { skill, age, ...(gender ? { gender } : {}) } : null;
}
