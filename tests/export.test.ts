import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildCvMd, exportCareerOps } from "../src/export-careerops.js";
import { loadProfile } from "../src/validate.js";

const profile = loadProfile("tests/fixtures/profile.fixture.yml");
const tmp: string[] = [];
const dir = (prefix: string) => {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  tmp.push(d);
  return d;
};
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("buildCvMd", () => {
  const md = buildCvMd(profile, [], new Date("2026-06-15"));

  it("includes contact, summary, every shareable bullet, skills and education", () => {
    expect(md).toContain("# CV -- Pat Example");
    expect(md).toContain("pat@example.com");
    expect(md).toContain("8 years of experience");
    expect(md).toContain("Built an inventory sync service that cut manual stock counts by 40%.");
    expect(md).toContain("Set up a CI pipeline"); // bullets outside any one track are all included
    expect(md).toContain("Vendor management");
    expect(md).toContain("BS Computer Science");
    expect(md).toMatch(/Senior Software Developer\*\*\s+September 2020 - June 2022/);
  });

  it("uses the redacted wording and never the internal-only bullets", () => {
    expect(md).toContain("Led an ERP rollout for a manufacturing client");
    expect(md).not.toContain("Initech");
    expect(md).not.toContain("internal audit");
  });

  it("throws if a banned term would be written", () => {
    expect(() => buildCvMd(profile, ["Vendor management"], new Date())).toThrow(/banned term/);
  });
});

describe("exportCareerOps", () => {
  it("writes cv.md into a career-ops checkout and nowhere else", () => {
    const co = dir("co-");
    writeFileSync(path.join(co, "package.json"), JSON.stringify({ name: "career-ops" }));
    const banned = path.join(co, "banned.txt");
    writeFileSync(banned, "Initech\n");
    const out = exportCareerOps({ profilePath: "tests/fixtures/profile.fixture.yml", careerOpsDir: co, bannedPath: banned });
    expect(out).toBe(path.join(co, "cv.md"));
    expect(readFileSync(out, "utf8")).toContain("# CV -- Pat Example");
  });

  it("refuses a folder that is not a career-ops checkout", () => {
    const other = dir("other-");
    expect(() => exportCareerOps({ profilePath: "tests/fixtures/profile.fixture.yml", careerOpsDir: other })).toThrow(/career-ops/);
    expect(existsSync(path.join(other, "cv.md"))).toBe(false);
  });
});
