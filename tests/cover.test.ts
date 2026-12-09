import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkPdf } from "../src/atscheck.js";
import { coverProblems } from "../src/cover.js";
import { tailor, type PlanInput } from "../src/tailor.js";
import { loadProfile } from "../src/validate.js";

const FIXTURE = "tests/fixtures/profile.fixture.yml";
const profile = loadProfile(FIXTURE);
const NOW = new Date("2026-06-15"); // 8 years after the 2018-03 start
const ctx = { profile, company: "Initrode Labs", role: "Platform Engineer", mentions: [] as string[], asOf: NOW };

const GOOD = [
  "I am applying for the Platform Engineer role at Initrode Labs. I have 8 years of experience building TypeScript services and leading teams.",
  "At Acme Widgets I built an inventory sync service that cut manual stock counts by 40%. At Globex Corp I manage a team of four engineers and two analysts.",
];

describe("coverProblems", () => {
  it("passes a letter built only from profile facts and the target company and role", () => {
    expect(coverProblems(GOOD, ctx)).toEqual([]);
  });

  it("does not treat a capitalized sentence opener as a tool", () => {
    expect(coverProblems([GOOD[0]!, "When I joined Globex Corp I led a team. That work taught me a lot, and through it I learned plenty."], ctx)).toEqual([]);
  });

  it("flags a tool, number or title the profile does not support", () => {
    expect(coverProblems([...GOOD, "I also run Kubernetes clusters."], ctx).join("\n")).toMatch(/kubernetes/i);
    expect(coverProblems([GOOD[0]!, GOOD[1]!.replace("40%", "60%")], ctx).join("\n")).toContain("60%");
  });

  it("flags a wrong years-of-experience claim", () => {
    const p = coverProblems([GOOD[0]!.replace("8 years", "12 years"), GOOD[1]!], ctx);
    expect(p.join("\n")).toContain("years");
  });

  it("allows a term only when it is listed in mentions", () => {
    const letter = [...GOOD, "I have not run Kubernetes in production, and I am keen to learn it."];
    expect(coverProblems(letter, ctx).join("\n")).toMatch(/kubernetes/i);
    expect(coverProblems(letter, { ...ctx, mentions: ["Kubernetes"] })).toEqual([]);
  });

  it("rejects redacted client wording and Digital Advisor", () => {
    expect(coverProblems([...GOOD, "I led the ERP rollout for Initech."], ctx).join("\n")).toMatch(/initech/i);
    expect(coverProblems([...GOOD, "I was a Digital Advisor."], ctx).join("\n")).toMatch(/digital advisor/i);
  });
});

describe("tailor with a cover letter", () => {
  let root: string;
  let work: string;
  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), "cover-out-"));
    work = mkdtempSync(path.join(tmpdir(), "cover-in-"));
    process.env.OUTPUT_ROOT = root;
    writeFileSync(path.join(work, "jd.md"), "# Platform Engineer\nTypeScript.\n");
  });
  afterAll(() => {
    delete process.env.OUTPUT_ROOT;
    rmSync(root, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  });
  const plan = (over: Partial<PlanInput> = {}): PlanInput => ({
    company: "Initrode Labs",
    role: "Platform Engineer",
    track: "dev-mgr",
    bullets: [{ id: "acme-inventory-sync" }, { id: "globex-team-lead" }],
    coverLetter: { paragraphs: GOOD },
    ...over,
  });
  const run = (p: PlanInput) => tailor({ jdPath: path.join(work, "jd.md"), plan: p, profilePath: FIXTURE, bannedPath: "tests/fixtures/banned-terms.fixture.txt", now: NOW });

  it("writes a one-page MO_MEER_COVER_LETTER.pdf and .md beside the resume, and lists the letter in the notes", async () => {
    const r = await run(plan());
    const pdf = path.join(r.dir, "MO_MEER_COVER_LETTER.pdf");
    expect(checkPdf(pdf, { headings: [] }).ok).toBe(true);
    const md = readFileSync(path.join(r.dir, "MO_MEER_COVER_LETTER.md"), "utf8");
    expect(md).toContain("Dear Hiring Team,");
    expect(md).toContain("Initrode Labs");
    expect(md).toContain("Pat Example");
    expect(readFileSync(path.join(r.dir, "tailoring-notes.md"), "utf8")).toMatch(/## Cover letter[\s\S]*40%/);
  }, 60_000);

  it("blocks the whole build, writing nothing, when the letter makes an unsupported claim", async () => {
    const bad = plan({ company: "Letterbad Co", coverLetter: { paragraphs: [GOOD[0]!, "I run Kubernetes clusters at scale."] } });
    await expect(run(bad)).rejects.toThrow(/cover letter[\s\S]*kubernetes/i);
    expect(existsSync(path.join(root, "applications", "2026-06-letterbad-co-platform-engineer"))).toBe(false);
  }, 60_000);

  it("builds no letter when the plan has none", async () => {
    const r = await run(plan({ company: "Noletter Co", coverLetter: undefined }));
    expect(existsSync(path.join(r.dir, "MO_MEER_COVER_LETTER.pdf"))).toBe(false);
  }, 60_000);
});
