import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novelWords, tailor, type PlanInput } from "../src/tailor.js";

const FIXTURE = "tests/fixtures/profile.fixture.yml";
let root: string;
let work: string;
const NOW = new Date("2026-06-15");

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "tailor-out-"));
  work = mkdtempSync(path.join(tmpdir(), "tailor-in-"));
  process.env.OUTPUT_ROOT = root;
});
afterAll(() => {
  delete process.env.OUTPUT_ROOT;
  rmSync(root, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

const JD = "# Platform Engineer\nWe need TypeScript, CI pipelines and inventory systems. Kubernetes is a plus.\n";
const REWORDED = "Built a service to sync inventory, cutting manual stock counts by 40%.";
const base = (over: Partial<PlanInput> = {}): PlanInput => ({
  company: "Initech Labs",
  role: "Platform Engineer",
  track: "dev-mgr",
  bullets: [{ id: "acme-ci-pipeline" }, { id: "acme-inventory-sync" }, { id: "globex-team-lead" }],
  keywords: ["TypeScript", "CI pipeline", "inventory", "Kubernetes"],
  gaps: ["Kubernetes"],
  ...over,
});
const run = (plan: PlanInput, extra: { force?: boolean } = {}) => {
  const jd = path.join(work, "jd.md");
  writeFileSync(jd, JD);
  return tailor({ jdPath: jd, plan, profilePath: FIXTURE, bannedPath: "tests/fixtures/banned-terms.fixture.txt", now: NOW, ...extra });
};

describe("tailor", () => {
  it("writes jd.md, MO_MEER_RESUME.pdf and tailoring-notes.md into applications/<yyyy-mm>-<company>-<role>", async () => {
    const r = await run(base());
    expect(r.dir).toBe(path.join(root, "applications", "2026-06-initech-labs-platform-engineer"));
    for (const f of ["jd.md", "MO_MEER_RESUME.pdf", "tailoring-notes.md"]) expect(existsSync(path.join(r.dir, f)), f).toBe(true);
    expect(readFileSync(path.join(r.dir, "jd.md"), "utf8")).toBe(JD);
    expect(r.pages).toBe(1);
  }, 60_000);

  it("orders bullets as planned and lists changes, matched keywords and gaps in the notes", async () => {
    const r = await run(base(), { force: true });
    const notes = readFileSync(path.join(r.dir, "tailoring-notes.md"), "utf8");
    expect(notes).toContain("Initech Labs");
    expect(notes).toMatch(/Added[\s\S]*globex-team-lead|Removed|Reordered/); // diff vs the dev-mgr base is reported
    expect(notes).toMatch(/Matched[\s\S]*TypeScript/);
    expect(notes).toMatch(/Not on the resume[\s\S]*Kubernetes/);
    expect(notes).toMatch(/Gaps[\s\S]*Kubernetes/);
  }, 60_000);

  it("rewords a bullet from a declared source and lists every new word in the notes", async () => {
    const r = await run(base({ bullets: [{ id: "acme-ci-pipeline" }, { id: "acme-inventory-sync", text: REWORDED }] }), { force: true });
    const notes = readFileSync(path.join(r.dir, "tailoring-notes.md"), "utf8");
    expect(notes).toContain(REWORDED);
    expect(notes).toMatch(/New words[^\n]*cutting/);
    expect(notes).toContain("Built an inventory sync service"); // the source text, for comparison
  }, 60_000);

  it("blocks a reworded bullet that adds a tool, and writes nothing", async () => {
    const text = "Built a Kubernetes service to sync inventory, cutting manual stock counts by 40%.";
    await expect(run(base({ company: "Blocked Co", bullets: [{ id: "acme-inventory-sync", text }] }))).rejects.toThrow(/kubernetes/i);
    expect(existsSync(path.join(root, "applications", "2026-06-blocked-co-platform-engineer"))).toBe(false);
  }, 60_000);

  it("blocks a changed number even with a declared source", async () => {
    const text = REWORDED.replace("40%", "60%");
    await expect(run(base({ company: "Num Co", bullets: [{ id: "acme-inventory-sync", text }] }))).rejects.toThrow(/60%/);
  }, 60_000);

  it("rejects internal-only and unknown bullets, and a client name in the text", async () => {
    await expect(run(base({ company: "Int Co", bullets: [{ id: "globex-internal-audit" }] }))).rejects.toThrow(/internal-only/);
    await expect(run(base({ company: "Unk Co", bullets: [{ id: "nope" }] }))).rejects.toThrow(/Unknown bullet/);
    const leak = "Led the ERP rollout for Initech across three plants.";
    await expect(run(base({ company: "Leak Co", bullets: [{ id: "globex-erp-rollout", text: leak }] }))).rejects.toThrow(/Initech|must never render|Leak/);
  }, 60_000);

  it("refuses to overwrite an existing application unless forced", async () => {
    await run(base({ company: "Twice Co" }));
    await expect(run(base({ company: "Twice Co" }))).rejects.toThrow(/already exists/);
    await expect(run(base({ company: "Twice Co" }), { force: true })).resolves.toBeDefined();
  }, 60_000);
});

describe("novelWords", () => {
  it("lists every word absent from the sources, lowercased and de-duplicated", () => {
    expect(novelWords("Cut costs by 40% with Kubernetes, Kubernetes!", ["Cut costs by 40% with Azure."])).toEqual(["kubernetes"]);
    expect(novelWords("Led a team", ["Managed a team"])).toEqual(["led"]);
    expect(novelWords("Same words here", ["same WORDS here."])).toEqual([]);
  });
});
