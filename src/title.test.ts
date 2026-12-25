import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isKnownPath, pageMeta, pageName } from "./shared/seo";
import { titleFor } from "./title";

describe("tab titles", () => {
  it("names every page in the app", () => {
    // Every address in the router. A new page needs a title in shared/seo.ts.
    const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    const paths = [...app.matchAll(/\{ path: "([^"*]+)", element|^\s+path: "([^"*]+)",$/gm)].map((m) => m[1] ?? m[2]).filter((p) => p !== "/" && p !== "/t/:tid");
    expect(paths.length).toBeGreaterThan(40);
    for (const p of paths) {
      const path = (p.startsWith("/") ? p : `/t/spring-open/${p}`).replace(/:\w+/g, "x1");
      expect(isKnownPath(path), path).toBe(true);
      expect(pageName(path), path).toBeTruthy();
      expect(pageName(path), path).not.toBe("Page not found");
    }
  });

  it("puts the page first, then the tournament", () => {
    expect(titleFor("/", null, null)).toBe("Ordinal · Pickleball tournament software");
    expect(titleFor("/find", null, null)).toBe("Find a tournament · Ordinal");
    expect(titleFor("/t/a", null, "Spring Open")).toBe("Spring Open · Ordinal");
    expect(titleFor("/t/a/courts", null, "Spring Open")).toBe("Courts · Spring Open · Ordinal");
    expect(titleFor("/t/a/events/e1", "Mixed 3.5", "Spring Open")).toBe("Mixed 3.5 · Spring Open · Ordinal");
    expect(titleFor("/leagues/x", "Friday Ladder", null)).toBe("Friday Ladder · Ordinal");
  });

  it("never names an event, league or person from the address alone", () => {
    for (const p of ["/t/spring-open", "/t/spring-open/courts", "/leagues/friday-ladder", "/clubs/river-club", "/u/ann"]) expect(pageMeta(p).title).not.toMatch(/spring|friday|river|ann/i);
    expect(pageMeta("/no-such-page").title).toBe("Page not found · Ordinal");
    expect(titleFor("/t/a/no-such-page", null, "Spring Open")).toBe("Page not found · Spring Open · Ordinal");
  });
});
