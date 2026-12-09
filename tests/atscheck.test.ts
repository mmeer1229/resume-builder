import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkPdf, extractText } from "../src/atscheck.js";
import { popplerTool, runPoppler } from "../src/poppler.js";
import { buildHtml, renderPdf } from "../src/render.js";
import { selectBullets } from "../src/select.js";
import { loadProfile } from "../src/validate.js";

const profile = loadProfile("tests/fixtures/profile.fixture.yml");
// 1x1 transparent PNG.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const resumeHtml = (photoDataUri: string | null) =>
  buildHtml({ profile, track: "dev-mgr", selected: selectBullets(profile, "dev-mgr", 6), summary: "A summary.", photoDataUri });

const LOREM = "Delivered reliable internal tooling for a mid-sized team and documented every release carefully. ".repeat(4);
const H = { exp: "PROFESSIONAL EXPERIENCE", skills: "TECHNICAL SKILLS", edu: "EDUCATION" };
const contact = "<p>Pat Example</p><p>pat@example.com | 555-010-0199</p>";
const flowing = (body = "") =>
  `${contact}<h2>${H.exp}</h2><p>${LOREM}</p><h2>${H.skills}</h2><p>TypeScript, SQL</p><h2>${H.edu}</h2><p>BSc Example</p>${body}`;
const positioned = (order: string[]) =>
  contact + order.map((h, i) => `<h2 style="position:absolute;left:40px;top:${200 + i * 100}px">${h}</h2>`).join("") + `<p>${LOREM}</p>`;

describe("atscheck", () => {
  let dir: string;
  let pdfOf: (html: string, name: string) => Promise<string>;
  let close: () => Promise<void>;
  const prevRoot = process.env.OUTPUT_ROOT;
  const prevBin = process.env.POPPLER_BIN;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "atscheck-test-"));
    process.env.OUTPUT_ROOT = dir;
    const browser = await chromium.launch();
    close = () => browser.close();
    pdfOf = async (html, name) => {
      const page = await browser.newPage();
      await page.setContent(html);
      const out = path.join(dir, name);
      writeFileSync(out, await page.pdf({ format: "Letter" }));
      await page.close();
      return out;
    };
  }, 60_000);

  afterAll(async () => {
    await close();
    if (prevRoot === undefined) delete process.env.OUTPUT_ROOT;
    else process.env.OUTPUT_ROOT = prevRoot;
    if (prevBin === undefined) delete process.env.POPPLER_BIN;
    else process.env.POPPLER_BIN = prevBin;
    rmSync(dir, { recursive: true, force: true });
  });

  it("fails when words are glued after a comma in the extracted text", async () => {
    const out = await pdfOf(flowing("<p>Frameworks: React, Node.js, Express,Vue.js</p>"), "glued.pdf");
    const r = checkPdf(out);
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toContain("Express,Vue");
  }, 30_000);

  it("passes a PDF from the real renderer path", async () => {
    const out = await renderPdf(resumeHtml(null), path.join("bases", "fixture.pdf"));
    expect(checkPdf(out)).toEqual({ ok: true, pages: 1, problems: [] });
  }, 30_000);

  it("fails a two-page PDF with a pages problem", async () => {
    const r = checkPdf(await pdfOf(flowing('<div style="break-before:page">page two</div>'), "two.pdf"));
    expect(r.ok).toBe(false);
    expect(r.pages).toBe(2);
    expect(r.problems.join("\n")).toMatch(/page/i);
  });

  it("fails when headings are visually ordered EDUCATION, TECHNICAL SKILLS, PROFESSIONAL EXPERIENCE", async () => {
    const r = checkPdf(await pdfOf(positioned([H.edu, H.skills, H.exp]), "scrambled.pdf"));
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toMatch(/heading.*order|order.*heading/i);
  });

  it("passes the same positioned layout when the order is correct", async () => {
    expect(checkPdf(await pdfOf(positioned([H.exp, H.skills, H.edu]), "ordered.pdf")).problems).toEqual([]);
  });

  it("fails when the email is missing", async () => {
    const r = checkPdf(await pdfOf(flowing().replace("pat@example.com", "at example dot com"), "noemail.pdf"));
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toMatch(/email/i);
  });

  it("checks expectedSequence order", async () => {
    const pdf = await pdfOf(flowing(), "seq.pdf");
    const seq = ["Pat Example", "PROFESSIONAL EXPERIENCE", "Delivered   reliable internal TOOLING", "BSc Example"];
    expect(checkPdf(pdf, { expectedSequence: seq }).ok).toBe(true);
    const swapped = [seq[0]!, seq[3]!, seq[2]!, seq[1]!];
    const r = checkPdf(pdf, { expectedSequence: swapped });
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toMatch(/Out of order: "Delivered/);
    expect(checkPdf(pdf, { expectedSequence: ["Pat Example", "no such text"] }).problems.join("\n")).toMatch(/Missing: "no such text"/);
  });

  it("fails an image-only style PDF on the short-text check", async () => {
    const r = checkPdf(await pdfOf(`<img src="${PNG}" style="width:600px;height:800px">`, "image.pdf"));
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toMatch(/image-only/);
  });

  it("extracts the same text in the same order with and without the headshot", async () => {
    const withPhoto = await renderPdf(resumeHtml(PNG), path.join("bases", "photo.pdf"));
    const without = await renderPdf(resumeHtml(null), path.join("bases", "nophoto.pdf"));
    // The no-photo header is one line instead of two, so only line breaks differ.
    const flat = (p: string) => extractText(p).replace(/\s+/g, "");
    expect(flat(withPhoto)).toBe(flat(without));
  }, 30_000);

  it("matches an expected string whose hyphenated word wraps across lines", async () => {
    const html = `<html><body style="width:2.2in;font:12pt sans-serif"><p>Handled sensitive debt-management data for clients</p></body></html>`;
    const pdf = await renderPdf(html, path.join("bases", "wrap.pdf"));
    expect(extractText(pdf)).toMatch(/debt-?\s*management/); // poppler may drop the hyphen at the wrap
    expect(checkPdf(pdf, { expectedSequence: ["Handled sensitive debt-management data for clients"] }).problems.join()).not.toMatch(/Missing: "|Out of order/);
  }, 30_000);

  it("popplerTool ignores a nonexistent POPPLER_BIN and runPoppler names the failing tool", () => {
    process.env.POPPLER_BIN = path.join(dir, "no-such-folder");
    expect(popplerTool("pdfinfo")).not.toContain("no-such-folder");
    expect(() => runPoppler("pdfinfo", [path.join(dir, "missing.pdf")])).toThrow(/pdfinfo/);
  });

  it("popplerTool honors an existing POPPLER_BIN", () => {
    writeFileSync(path.join(dir, "pdfinfo.exe"), "");
    process.env.POPPLER_BIN = dir;
    expect(popplerTool("pdfinfo")).toBe(path.join(dir, "pdfinfo.exe"));
  });
});
