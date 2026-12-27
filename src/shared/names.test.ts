import { describe, expect, it } from "vitest";
import { shortNames, sortIds } from "./names";

const short = (...names: string[]) => Object.values(shortNames(Object.fromEntries(names.map((n, i) => [`p${i}`, n]))));

describe("shortNames", () => {
  it("shows the first name and last initial", () => {
    expect(short("Ann Baker", "  Ben   Cole ", "Cher", "Dana Marie Fox", "Eli Grant Jr.", "zoe young")).toEqual(["Ann B.", "Ben C.", "Cher", "Dana F.", "Eli G.", "zoe Y."]);
  });
  it("adds letters only for people who'd look the same", () => {
    expect(short("John Smith", "John Stone", "John Baker", "Jane Smith")).toEqual(["John Sm.", "John St.", "John B.", "Jane S."]);
    expect(short("John Smith", "John Stone", "John Stark")).toEqual(["John Sm.", "John Sto.", "John Sta."]);
    expect(short("Ann Lee", "Ann Leeson")).toEqual(["Ann Lee", "Ann Lees."]);
    expect(short("JOSÉ Díaz", "jose Duran")).toEqual(["JOSÉ Dí.", "jose Du."]);
  });
  it("leaves deleted accounts alone", () => {
    expect(short("Deleted account", "Deleted account")).toEqual(["Deleted account", "Deleted account"]);
  });
  it("shows matching full names in full", () => {
    expect(short("Ann May Baker", "Ann Baker")).toEqual(["Ann May Baker", "Ann Baker"]);
  });
  it("sorts by first name, then last", () => {
    const names = shortNames({ a: "Zed Abel", b: "ann Cole", c: "Ann Baker", d: "Ben Young" });
    expect(sortIds(names, ["a", "b", "c", "d"])).toEqual(["c", "b", "d", "a"]);
  });
});
