import { describe, expect, it } from "vitest";
import { applicationDir, slug } from "../src/folders.js";
import { resolveOutputPath } from "../src/pathguard.js";

describe("folders", () => {
  it("slugs to lowercase ascii with single hyphens", () => {
    expect(slug("Acme Widgets, Inc.")).toBe("acme-widgets-inc");
    expect(slug("R&D Café")).toBe("r-and-d-cafe");
    expect(slug("  --IT Manager (Remote)-- ")).toBe("it-manager-remote");
  });

  it("builds applications/<yyyy-mm>-<company>-<role>", () => {
    expect(applicationDir("2026-11", "Acme Widgets", "Staff Engineer")).toBe("applications/2026-11-acme-widgets-staff-engineer");
  });

  it("caps long names without a trailing hyphen", () => {
    const d = applicationDir("2026-11", "A".repeat(39) + " B", "Role");
    expect(d.endsWith("-role")).toBe(true);
    expect(d).not.toMatch(/--/);
  });

  it("rejects a bad month and empty names", () => {
    expect(() => applicationDir("2026-13", "A", "B")).toThrow(/YYYY-MM/);
    expect(() => applicationDir("2026-11", "!!!", "B")).toThrow(/letter or digit/);
  });

  it("neutralizes traversal and reserved names, and always lands in the path guard's applications folder", () => {
    for (const [c, r] of [["../../OLS", "x"], ["..\bases", "y"], ["CON", "NUL"], ["a/b", "c:d"]] as const) {
      const d = applicationDir("2026-11", c, r);
      expect(d).toMatch(/^applications\/2026-11-[a-z0-9-]+$/);
      expect(() => resolveOutputPath(`${d}/resume.pdf`, "C:\tmp\root")).not.toThrow();
    }
  });
});
