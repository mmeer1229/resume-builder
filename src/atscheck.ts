import { fileURLToPath } from "node:url";
import { runPoppler } from "./poppler.js";

export type AtsResult = { ok: boolean; pages: number; problems: string[] };

const HEADINGS = ["PROFESSIONAL EXPERIENCE", "TECHNICAL SKILLS", "EDUCATION"];
const MIN_TEXT = 300;

// Default reading order (no -layout) is what most ATS parsers see.
export const extractText = (pdfPath: string): string => runPoppler("pdftotext", ["-enc", "UTF-8", pdfPath, "-"]);

export function pageCount(pdfPath: string): number {
  const m = /^Pages:\s+(\d+)/m.exec(runPoppler("pdfinfo", [pdfPath]));
  if (!m) throw new Error(`pdfinfo gave no page count for ${pdfPath}`);
  return Number(m[1]);
}

// NFKC folds ligatures (fi, fl) back to plain letters. Whitespace and hyphens are dropped because
// pdftotext joins a word broken at a line-end hyphen ("debt-" / "management" -> "debtmanagement").
const norm = (s: string) => s.normalize("NFKC").replace(/[\s­-]+/g, "").toLowerCase();

export function checkPdf(pdfPath: string, opts: { expectedSequence?: string[]; headings?: string[]; pages?: number } = {}): AtsResult {
  const headings = opts.headings ?? HEADINGS; // a cover letter has none
  const problems: string[] = [];
  const pages = pageCount(pdfPath);
  const text = extractText(pdfPath);
  const flat = text.normalize("NFKC").replace(/\s+/g, " ");

  const wantPages = opts.pages ?? 1; // the most pages allowed
  if (pages < 1 || pages > wantPages) problems.push(`Expected ${wantPages === 1 ? "1 page" : `1 to ${wantPages} pages`}, found ${pages}`);
  if (text.trim().length < MIN_TEXT) problems.push(`Extracted text is only ${text.trim().length} characters (likely image-only)`);
  if (/[�-]/.test(text)) problems.push("Extracted text contains replacement or private-use characters (lost glyph mapping)");

  const at = headings.map((h) => flat.indexOf(h));
  const missing = headings.filter((_, i) => at[i] === -1);
  if (missing.length) problems.push(`Missing heading(s): ${missing.join(", ")}`);
  else if (at.some((v, i) => i > 0 && v < at[i - 1]!)) problems.push(`Headings out of order: expected ${headings.join(", ")}`);

  // A comma not followed by a space means the PDF text layer lost a word gap ("Express,Vue.js"), which breaks keyword search.
  const glued = text.match(/\S*[A-Za-z0-9)\]],[A-Za-z]\S*/g);
  if (glued) problems.push(`Words glued after a comma: ${[...new Set(glued)].slice(0, 5).join(", ")}`);

  if (!/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text)) problems.push("No email address found in extracted text");
  if (!/\+?\d[\d\s().-]{7,}\d/.test(text)) problems.push("No phone number found in extracted text");

  if (opts.expectedSequence) {
    const hay = norm(text);
    let from = 0;
    for (const s of opts.expectedSequence) {
      const i = hay.indexOf(norm(s), from);
      if (i === -1) {
        problems.push(`${hay.includes(norm(s)) ? "Out of order" : "Missing"}: "${s}"`);
        break;
      }
      from = i + norm(s).length;
    }
  }
  return { ok: problems.length === 0, pages, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pdf = process.argv[2];
  if (!pdf) {
    console.error("Usage: npm run atscheck -- <resume.pdf>");
    process.exit(1);
  }
  try {
    const r = checkPdf(pdf);
    if (r.ok) console.log(`PASS (${r.pages} page)`);
    else {
      console.log("FAIL");
      for (const p of r.problems) console.log(`  - ${p}`);
      process.exit(1);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
