import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractText } from "../src/atscheck.js";
import { buildBase } from "../src/cli.js";
import { popplerTool } from "../src/poppler.js";
import { buildHtml, renderPdf, titleLines } from "../src/render.js";
import { selectBullets } from "../src/select.js";
import { loadProfile } from "../src/validate.js";

const FIXTURE = "tests/fixtures/profile.fixture.yml";
const pdffonts = popplerTool("pdffonts");
const pdfinfo = popplerTool("pdfinfo");

const profile = loadProfile(FIXTURE);
const input = (over: Record<string, unknown> = {}) => ({
  profile,
  track: "dev-mgr" as const,
  selected: selectBullets(profile, "dev-mgr", 6),
  summary: "A summary.",
  photoDataUri: null,
  ...over,
});

describe("buildHtml", () => {
  it("escapes HTML in profile values", () => {
    const evil = { ...profile, contact: { ...profile.contact, name: "Pat <script>alert(1)</script> Ex" } };
    const html = buildHtml(input({ profile: evil, summary: 'Tom & "Jerry" <b>x</b> {{css}}' }));
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Tom &amp; &quot;Jerry&quot; &lt;b&gt;x&lt;/b&gt; {{css}}");
  });

  it("uses a plan headline in place of the track headline", () => {
    const html = buildHtml(input({ headline: "Software Developer" }));
    expect(html).toContain("<p>Software Developer | ");
    expect(html).not.toContain("Software Developer &amp; Manager");
  });

  it("has the name, the track headline and the sections in order", () => {
    const html = buildHtml(input());
    expect(html).toContain("Pat");
    expect(html).toContain("Example");
    expect(html).toContain("Software Developer &amp; Manager | Springfield, ZZ");
    const at = ["Professional Experience", "Technical Skills", "Education"].map((h) => html.indexOf(`<h2>${h}</h2>`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(html.indexOf("A summary.")).toBeLessThan(at[0]!);
  });

  it("renders the role note first and never internal-only text or Digital Advisor", () => {
    const html = buildHtml(input({ track: "it-mgr", selected: selectBullets(profile, "it-mgr", 6) }));
    expect(html).toContain("<li>Current role</li><li>");
    expect(html).not.toContain("internal audit of access controls");
    expect(html).not.toContain("Initech");
    expect(html).not.toMatch(/digital advisor/i);
  });

  it("renders the company line, then one dated title line per entry, then the bullets", () => {
    const html = buildHtml(input());
    const lines = [
      '<p class="where">Acme Widgets | Springfield, ZZ</p>',
      '<p class="title"><span class="t">Senior Software Developer</span> | <span class="dates">September 2020 - June 2022</span></p>',
      '<p class="title"><span class="t">Software Developer</span> | <span class="dates">March 2018 - September 2020</span></p>',
      '<ul class="bullets">',
    ].map((l) => html.indexOf(l));
    expect(lines.every((i) => i > 0)).toBe(true);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
  });

  it("renders a role without titles as one line from role.title and its dates", () => {
    const html = buildHtml(input({ track: "it-mgr", selected: selectBullets(profile, "it-mgr", 6) }));
    expect(html).toContain('<p class="where">Globex Corp | Remote</p>');
    expect(html).toContain('<span class="t">Manager, Digital Solutions</span> | <span class="dates">July 2022 - Present</span>');
    expect(html.match(/<p class="title">/g)).toHaveLength(1);
  });

  it("shows one current-title line with the full tenure on singleTitleTracks, and the full history elsewhere", () => {
    const single = { ...profile, roles: profile.roles.map((r) => (r.id === "acme" ? { ...r, singleTitleTracks: ["dev-mgr" as const] } : r)) };
    const dev = buildHtml(input({ profile: single, selected: selectBullets(single, "dev-mgr", 6) }));
    expect(dev).toContain('<span class="t">Senior Software Developer</span> | <span class="dates">March 2018 - June 2022</span>');
    expect(dev).not.toContain("September 2020 - June 2022");
    const acme = single.roles.find((r) => r.id === "acme")!;
    expect(titleLines(acme, "consulting").map((t) => t.dates)).toContain("September 2020 - June 2022");
  });

  it("does not render the note when titles exist, but still does without titles", () => {
    const noted = { ...profile, roles: profile.roles.map((r) => (r.id === "acme" ? { ...r, note: "Promoted twice" } : r)) };
    const html = buildHtml(input({ profile: noted }));
    expect(html).not.toContain("Promoted twice");
    expect(html).toContain("<li>Current role</li>"); // globex has a note and no titles
  });

  it("omits the photo element when there is no photo", () => {
    expect(buildHtml(input())).not.toContain("<img");
    expect(buildHtml(input({ photoDataUri: "data:image/jpeg;base64,AAAA" }))).toContain('<img class="photo"');
  });

  it("throws a Leak error when a banned term is in the summary", () => {
    expect(() => buildHtml(input({ summary: "Worked with Initech daily.", bannedTerms: ["Initech"] }))).toThrow(/^Leak:/);
  });

  it("throws a Leak error for banned terms in skills", () => {
    const p = { ...profile, skills: [{ group: "Tools", items: ["Secretsoft"] }] };
    expect(() => buildHtml(input({ profile: p, bannedTerms: ["Secretsoft"] }))).toThrow(/^Leak:/);
  });
});

describe("PDF output", () => {
  let root: string;
  let pdfPath: string;
  const prevRoot = process.env.OUTPUT_ROOT;

  beforeAll(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), "resume-test-"));
    process.env.OUTPUT_ROOT = root;
    pdfPath = await buildBase({ track: "dev-mgr", profilePath: FIXTURE, budget: 6, bannedPath: "tests/fixtures/banned-terms.fixture.txt" });
  }, 60_000);

  afterAll(() => {
    if (prevRoot === undefined) delete process.env.OUTPUT_ROOT;
    else process.env.OUTPUT_ROOT = prevRoot;
    rmSync(root, { recursive: true, force: true });
  });

  it("writes a PDF under bases\\", () => {
    expect(pdfPath).toBe(path.join(root, "bases", "MO_MEER_RESUME_DEV_MGR.pdf"));
    expect(readFileSync(pdfPath).subarray(0, 4).toString()).toBe("%PDF");
  });

  it("refuses to write outside bases/ and applications/", async () => {
    await expect(renderPdf("<p>x</p>", path.join(root, "elsewhere", "x.pdf"))).rejects.toThrow(/PathGuard/);
    await expect(renderPdf("<p>x</p>", "..\\escape.pdf")).rejects.toThrow(/PathGuard/);
  });

  it.skipIf(!existsSync(pdffonts))("embeds Gill Sans (skipped: pdffonts.exe not found)", () => {
    expect(execFileSync(pdffonts, [pdfPath]).toString()).toMatch(/Gill/i);
  });

  it("puts the dated title lines in the PDF text, in order, before the bullets", () => {
    const text = extractText(pdfPath).replace(/\s+/g, " ");
    const at = ["Acme Widgets | Springfield, ZZ", "SENIOR SOFTWARE DEVELOPER | September 2020 - June 2022", "SOFTWARE DEVELOPER | March 2018 - September 2020", "Built an inventory sync"].map((s) => text.indexOf(s));
    expect(at.every((i) => i >= 0), JSON.stringify(at)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it.skipIf(!existsSync(pdfinfo))("fits on exactly one page (skipped: pdfinfo.exe not found)", () => {
    expect(execFileSync(pdfinfo, [pdfPath]).toString()).toMatch(/Pages:\s+1\b/);
  });
});
