import { describe, expect, it } from "vitest";
import { ageOn, checkEligibility, describeRules, divisionGenderFromName, genderFits, genderNote, playerProblem, ratingFor, teamProblem, type PlayerFacts } from "./eligibility";

const p = (over: Partial<PlayerFacts> = {}): PlayerFacts => ({ name: "Ann", ors: null, dupr: null, birthDate: null, ...over });
const ASOF = "2027-03-07";

describe("eligibility rules", () => {
  it("'either' uses the higher of ORS and DUPR, so a player can't pick the lower one", () => {
    const rule = { source: "either" as const, max: 3.5 };
    expect(ratingFor(rule, p({ ors: 3.4, dupr: 3.9 }))).toBe(3.9);
    expect(playerProblem({ skill: rule }, p({ ors: 3.4, dupr: 3.9 }), ASOF, true)).toBe("Your rating 3.9 is above this division's limit of 3.5.");
    expect(playerProblem({ skill: rule }, p({ ors: 3.4 }), ASOF)).toBeNull();
    expect(playerProblem({ skill: { source: "ors", min: 4 } }, p({ ors: 3.75, dupr: 4.5 }), ASOF)).toBe("Ann's ORS 3.75 is below this division's minimum of 4.0.");
  });

  it("unrated players need the director's OK", () => {
    expect(playerProblem({ skill: { source: "dupr", max: 3.5 } }, p(), ASOF, true)).toMatch(/needs a DUPR rating\. Add your DUPR/);
    expect(playerProblem({ skill: { source: "dupr", max: 3.5, allowUnrated: true } }, p(), ASOF, true)).toBeNull();
  });

  it("ages are whole years on the tournament's first day", () => {
    expect(ageOn("1977-03-07", ASOF)).toBe(50);
    expect(ageOn("1977-03-08", ASOF)).toBe(49);
    const fifty = { age: { min: 50 } };
    expect(playerProblem(fifty, p({ birthDate: "1977-03-07" }), ASOF)).toBeNull();
    expect(playerProblem(fifty, p({ birthDate: "1977-03-08" }), ASOF, true)).toBe("You must be at least 50 to play this division.");
    expect(playerProblem(fifty, p(), ASOF, true)).toMatch(/Add your date of birth/);
    expect(playerProblem({ age: { max: 18 } }, p({ birthDate: "2008-01-01" }), ASOF)).toBe("Ann must be 18 or younger to play this division.");
  });

  it("caps a doubles team's combined rating", () => {
    const rules = { skill: { source: "either" as const, teamMax: 7 } };
    expect(teamProblem(rules, [p({ dupr: 3.5 }), p({ ors: 3.5 })])).toBeNull();
    expect(teamProblem(rules, [p({ dupr: 3.75 }), p({ ors: 3.5 })])).toBe("Your team's combined rating 7.25 is above this division's limit of 7.0.");
  });

  it("validates and describes a director's rules", () => {
    expect(checkEligibility(null, 2)).toBeNull();
    expect(checkEligibility({ skill: { source: "either" }, age: {} }, 2)).toBeNull();
    expect(() => checkEligibility({ skill: { min: 4, max: 3 } }, 2)).toThrow(/minimum rating is above/);
    expect(() => checkEligibility({ skill: { max: 9 } }, 2)).toThrow(/between 2 and 8/);
    expect(() => checkEligibility({ skill: { source: "utr", max: 4 } }, 2)).toThrow(/ORS, DUPR or either/);
    // Singles ignores a team cap
    expect(checkEligibility({ skill: { teamMax: 7 }, age: { min: 50 } }, 1)).toEqual({ skill: null, age: { min: 50, max: null } });
    const rules = checkEligibility({ skill: { source: "either", min: 3, max: 3.5, teamMax: 7, allowUnrated: true }, age: { min: 50 } }, 2);
    expect(describeRules(rules)).toEqual(["Rated 3.0–3.5 (ORS or DUPR)", "Team total up to 7.0", "Unrated players welcome", "Ages 50+"]);
  });

  it("gender: never blocks; a mismatch only gets a friendly heads-up", () => {
    expect(genderFits("men", "male")).toBe(true);
    expect(genderFits("men", "female")).toBe(false);
    expect(genderFits("women", "male")).toBe(false);
    expect(genderFits("women", "female")).toBe(true);
    expect(genderFits("mixed", "male")).toBe(true);
    expect(genderFits("mixed", "female")).toBe(true);
    expect(genderFits("men", null)).toBe(true);
    expect(genderFits("women", null)).toBe(true);
    expect(genderFits(null, "female")).toBe(true);
    expect(playerProblem({ gender: "women" }, p({ gender: "male" }), ASOF, true)).toBeNull();
    expect(playerProblem({ gender: "men" }, p({ gender: "female" }), ASOF)).toBeNull();
    expect(genderNote("women", "male")).toMatch(/^Heads up: this is a women's division, and your account says male\. Everyone is welcome/);
    expect(genderNote("men", "female")).toMatch(/men's division, and your account says female/);
    expect(genderNote("men", "male")).toBeNull();
    expect(genderNote("mixed", "female")).toBeNull();
    expect(genderNote("women", null)).toBeNull();
    expect(describeRules({ gender: "women", age: { min: 50 } })).toEqual(["Women's division", "Ages 50+"]);
    expect(checkEligibility({ gender: "men" }, 2)).toEqual({ skill: null, age: null, gender: "men" });
    expect(() => checkEligibility({ gender: "boys" }, 2)).toThrow(/men's, women's, mixed or open/);
  });

  it("reads who a division is for from its name", () => {
    expect(divisionGenderFromName("Men's Doubles 3.5")).toBe("men");
    expect(divisionGenderFromName("Womens Singles Open")).toBe("women");
    expect(divisionGenderFromName("Mixed Doubles 4.0 50+")).toBe("mixed");
    expect(divisionGenderFromName("Ladies 3.0")).toBe("women");
    expect(divisionGenderFromName("Open Doubles 4.0")).toBeNull();
    expect(divisionGenderFromName("Mens 3.5")).toBe("men");
  });
});
