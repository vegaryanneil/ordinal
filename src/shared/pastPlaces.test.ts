import { describe, expect, it } from "vitest";
import { pastPlaces } from "./pastPlaces";

const at = (street: string) => ({ street, city: "Austin", state: "TX", postalCode: "78701" });
const t = (o: Partial<Parameters<typeof pastPlaces>[0][number]>) => ({ venue: "Rec", address: at("1 A St"), role: "director" as const, createdAt: 1, isDemo: false, ...o });

describe("pastPlaces", () => {
  it("lists each venue once, newest first, up to the limit", () => {
    const list = [t({ createdAt: 1 }), t({ createdAt: 5 }), t({ venue: "Club", address: at("2 B St"), createdAt: 9 }), t({ venue: "C", createdAt: 3 }), t({ venue: "D", createdAt: 2 })];
    expect(pastPlaces(list).map((p) => p.venue)).toEqual(["Club", "Rec", "C"]);
  });

  it("only offers places from tournaments you direct, with an address", () => {
    expect(pastPlaces([t({ role: "player" }), t({ role: null }), t({ address: null }), t({ venue: "" }), t({ isDemo: true })])).toEqual([]);
    expect(pastPlaces([t({ role: "co_director" })])).toHaveLength(1);
  });
});
