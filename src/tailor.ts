import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { z } from "zod";
import { checkPdf } from "./atscheck.js";
import { coverHtml, coverMarkdown, coverProblems } from "./cover.js";
import { factCheck, factTokens, type SourceIds } from "./factcheck.js";
import { capsFor, countPages, fitSelection, fitToOnePage, MINS, type Cut } from "./fit.js";
import { applicationDir, docFile } from "./folders.js";
import { resolveOutputPath } from "./pathguard.js";
import { loadBannedTerms, renderableText } from "./redact.js";
import { buildHtml, htmlToPdf, prepareHeadshot, renderPdf } from "./render.js";
import { effectiveWeight, trackSchema, type Profile, type Track } from "./schema.js";
import type { Selected } from "./select.js";
import { renderSummary, yearsOfExperience } from "./summary.js";
import { headlineFor } from "./tracks.js";
import { loadProfile, validateFile } from "./validate.js";

const nonBlank = z.string().refine((s) => s.trim() !== "", "must not be blank");

// What the tailoring agent writes: which bullets, in what order, with what rewording.
const planSchema = z.object({
  company: nonBlank,
  role: nonBlank,
  track: trackSchema,
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(), // defaults to the current month
  url: z.string().optional(),
  trackReason: z.string().optional(),
  summary: z.string().optional(), // may use {{years}}; omit to keep the base summary
  headline: z.string().trim().min(1).optional(), // header line under the name; omit to keep the track headline
  pages: z.union([z.literal(1), z.literal(2)]).default(1), // 2 builds a two-page resume with a higher bullet cap
  bullets: z.array(z.object({ id: z.string(), text: z.string().optional(), sourceIds: z.array(z.string()).optional() })).min(1),
  keywords: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  // Body paragraphs only; the greeting, date and sign-off are generated. `mentions` are JD terms the letter may name.
  coverLetter: z
    .object({ paragraphs: z.array(nonBlank).min(2).max(6), mentions: z.array(z.string()).default([]), greeting: z.string().optional() })
    .optional(),
});
export type PlanInput = z.input<typeof planSchema>;
type Plan = z.output<typeof planSchema>;

// Words in `text` that none of `sources` contains. The fact check cannot catch lowercase tool names or
// qualifier swaps (led -> owned), so every new word is listed for a human to read.
const wordsOf = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}$][\p{L}\p{N}.+#%$&'/-]*/gu) ?? []).map((w) => w.replace(/[.'/-]+$/, ""));
export function novelWords(text: string, sources: string[]): string[] {
  const known = new Set(sources.flatMap(wordsOf));
  return [...new Set(wordsOf(text).filter((w) => !known.has(w)))];
}

const has = (hay: string, kw: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${kw.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(hay);

export type TailorResult = { dir: string; pages: number; cuts: Cut[]; reworded: number };

type Item = { id: string; text: string; weight: number };

export async function tailor(opts: {
  jdPath: string;
  plan: PlanInput;
  profilePath?: string;
  bannedPath?: string;
  now?: Date;
  force?: boolean;
}): Promise<TailorResult> {
  const { jdPath, profilePath = "profile/profile.yml", bannedPath = "profile/banned-terms.txt", now = new Date(), force = false } = opts;
  const plan = planSchema.parse(opts.plan);
  const errors = validateFile(profilePath);
  if (errors.length) throw new Error(`Invalid profile:\n${errors.join("\n")}`);
  const profile = loadProfile(profilePath);
  const bannedTerms = loadBannedTerms(bannedPath);
  const track = plan.track;

  // Resolve every output path first: the guard throws before any work, and an existing folder is never overwritten silently.
  const month = plan.month ?? now.toISOString().slice(0, 7);
  const rel = applicationDir(month, plan.company, plan.role);
  const out = (f: string) => resolveOutputPath(`${rel}/${f}`);
  const [pdfPath, jdOut, notesPath, letterPdf, letterMd] = [out(docFile("RESUME", "pdf")), out("jd.md"), out("tailoring-notes.md"), out(docFile("COVER_LETTER", "pdf")), out(docFile("COVER_LETTER", "md"))];
  if (!force && [pdfPath, jdOut, notesPath, letterPdf, letterMd].some(existsSync)) throw new Error(`${path.dirname(pdfPath)} already exists; pass --force to overwrite`);
  if (!existsSync(jdPath)) throw new Error(`JD file not found: ${jdPath}`);

  // ---- bullets in the planned order, grouped by role in profile order ----
  const seen = new Set<string>();
  const byRole = new Map<string, Item[]>();
  const sourceIds: Record<string, string[]> = {};
  for (const pb of plan.bullets) {
    const b = profile.bullets.find((x) => x.id === pb.id);
    if (!b) throw new Error(`Unknown bullet id "${pb.id}"`);
    if (seen.has(b.id)) throw new Error(`Bullet "${b.id}" is listed twice`);
    seen.add(b.id);
    const own = renderableText(b);
    if (own === null) throw new Error(`Bullet "${b.id}" is internal-only and can never be used`);
    const text = pb.text?.trim() || own;
    if (text !== own) sourceIds[text] = pb.sourceIds ?? [b.id];
    const list = byRole.get(b.role) ?? [];
    list.push({ id: b.id, text, weight: effectiveWeight(b, track) });
    byRole.set(b.role, list);
  }
  const eligible = profile.roles.filter((r) => byRole.has(r.id)).map((r) => ({ role: r, bullets: byRole.get(r.id)! }));

  const years = yearsOfExperience(profile.roles.map((r) => r.start).sort()[0] ?? "", now);
  const baseSummary = renderSummary(profile.summaries[track], years);
  const summary = plan.summary?.trim() ? renderSummary(plan.summary.trim(), years) : baseSummary;
  const photoDataUri = profile.contact.photo ? await prepareHeadshot(path.resolve(profile.contact.photo)) : null;
  const html = (sel: Selected[]) => buildHtml({ profile, track, selected: sel, summary, photoDataUri, bannedTerms, headline: plan.headline });

  // ---- fit to one page: cut the lowest-weight bullet until it fits, as for the bases ----
  let selected: Selected[];
  let cuts: Cut[];
  const browser = await chromium.launch();
  try {
    ({ selected, cuts } = await fitSelection({
      eligible,
      caps: plan.pages === 2 ? Object.fromEntries(profile.roles.map((r) => [r.id, r.id === "ols" ? 16 : 8])) : capsFor(profile),
      maxPages: plan.pages,
      mins: MINS,
      label: `${plan.company} / ${plan.role}`,
      pagesFor: async (sel) => countPages(await htmlToPdf(browser, html(sel))),
    }));
  } finally {
    await browser.close();
  }

  // ---- checks block the build ----
  const finalHtml = html(selected);
  const facts = factCheck({ html: finalHtml, profile, track, sourceIds: sourceIds as SourceIds, asOf: now, headline: plan.headline });
  if (!facts.ok) throw new Error(`Fact check failed:\n${facts.problems.map((p) => `  - ${p}`).join("\n")}`);

  // The letter is checked before anything is written, so a bad letter leaves no folder behind.
  const letter = plan.coverLetter;
  const greeting = letter?.greeting?.trim() || "Dear Hiring Team,";
  if (letter) {
    const bad = coverProblems(letter.paragraphs, { profile, company: plan.company, role: plan.role, mentions: letter.mentions, asOf: now, bannedTerms });
    if (bad.length) throw new Error(`Cover letter check failed:\n${bad.map((p) => `  - ${p}`).join("\n")}`);
  }
  const pdf = await renderPdf(finalHtml, `${rel}/${docFile("RESUME", "pdf")}`);
  const flat = selected.flatMap((s) => s.bullets);
  const ats = checkPdf(pdf, { pages: plan.pages, expectedSequence: [profile.contact.name, plan.headline ?? headlineFor(track), summary, ...flat.map((b) => b.text)] });
  if (!ats.ok) throw new Error(`ATS check failed for ${pdf}:\n${ats.problems.map((p) => `  - ${p}`).join("\n")}`);

  if (letter) {
    const lpdf = await renderPdf(coverHtml({ profile, company: plan.company, role: plan.role, paragraphs: letter.paragraphs, greeting, asOf: now }), `${rel}/${docFile("COVER_LETTER", "pdf")}`);
    const lats = checkPdf(lpdf, { headings: [], expectedSequence: [profile.contact.name, greeting, ...letter.paragraphs] });
    if (!lats.ok) {
      rmSync(lpdf);
      throw new Error(`Cover letter ATS check failed (shorten it to one page?):\n${lats.problems.map((p) => `  - ${p}`).join("\n")}`);
    }
    writeFileSync(letterMd, coverMarkdown({ name: profile.contact.name, greeting, paragraphs: letter.paragraphs }));
  }

  copyFileSync(jdPath, jdOut);
  const notes = await buildNotes({ plan, profile, selected, cuts, summary, baseSummary, sourceIds, bannedTerms, photoDataUri, month });
  mkdirSync(path.dirname(notesPath), { recursive: true });
  writeFileSync(notesPath, notes);
  return { dir: path.dirname(pdfPath), pages: ats.pages, cuts, reworded: Object.keys(sourceIds).length };
}

async function buildNotes(a: {
  plan: Plan;
  profile: Profile;
  selected: Selected[];
  cuts: Cut[];
  summary: string;
  baseSummary: string;
  sourceIds: Record<string, string[]>;
  bannedTerms: string[];
  photoDataUri: string | null;
  month: string;
}): Promise<string> {
  const { plan, profile, selected, cuts, summary, baseSummary, sourceIds, bannedTerms } = a;
  const track: Track = plan.track;
  const { selected: baseSel } = await fitToOnePage({ profile, track, summary: baseSummary, photoDataUri: a.photoDataUri, bannedTerms });
  const ids = (s: Selected[]) => s.flatMap((r) => r.bullets.map((b) => b.id));
  const [mine, base] = [ids(selected), ids(baseSel)];
  const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : "- none");
  const reordered = mine.filter((i) => base.includes(i)).join() !== base.filter((i) => mine.includes(i)).join();

  const textOf = (id: string) => renderableText(profile.bullets.find((b) => b.id === id)!) ?? "";
  const rewordedBlocks = selected
    .flatMap((r) => r.bullets)
    .filter((b) => sourceIds[b.text])
    .map((b) => {
      const src = sourceIds[b.text]!;
      const novel = novelWords(b.text, src.map(textOf));
      return [
        `### ${b.id}`,
        `- Now: ${b.text}`,
        ...src.map((s) => `- Source (${s}): ${textOf(s)}`),
        `- New words: ${novel.length ? novel.join(", ") : "none"}`,
      ].join("\n");
    });

  const body = [...selected.flatMap((r) => r.bullets.map((b) => b.text)), summary, ...profile.skills.flatMap((s) => s.items)].join("\n");
  const matched = plan.keywords.filter((k) => has(body, k));
  const unmatched = plan.keywords.filter((k) => !has(body, k));
  const summaryNovel = novelWords(summary, [baseSummary]);

  return `# Tailoring notes: ${plan.company}, ${plan.role}

- Folder month: ${a.month}
- Track: ${track} (${plan.headline ?? headlineFor(track)})${plan.trackReason ? `. ${plan.trackReason}` : ""}
${plan.url ? `- Posting: ${plan.url}\n` : ""}- Checks passed: fact check, ATS check, leak check; ${plan.pages === 2 ? "up to 2 pages" : "1 page"}

## Changes from the ${track} base
### Added
${list(mine.filter((i) => !base.includes(i)))}
### Removed
${list(base.filter((i) => !mine.includes(i)))}
### Reordered
- ${reordered ? "yes, shared bullets are in a different order" : "no"}
### Cut to fit one page (lowest weight first)
${list(cuts.map((c) => `${c.id} (weight ${c.weight})`))}

## Summary
${summary === baseSummary ? "- Unchanged from the base." : `- Reworded: ${summary}\n- New words: ${summaryNovel.join(", ") || "none"}`}

## Reworded bullets (read every new word)
${rewordedBlocks.length ? rewordedBlocks.join("\n\n") : "None. Every bullet is the profile wording."}

## JD keywords
### Matched
${list(matched)}
### Not on the resume
${list(unmatched)}

## Gaps (the JD wants it, the profile does not support it)
${list(plan.gaps)}
${plan.coverLetter ? coverNotes(plan.coverLetter) : ""}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { jd: { type: "string" }, plan: { type: "string" }, profile: { type: "string" }, force: { type: "boolean" } },
  });
  (async () => {
    if (!values.jd || !values.plan) throw new Error("Usage: npm run tailor -- --jd <jd.md> --plan <plan.json> [--force]");
    const plan = JSON.parse(readFileSync(values.plan, "utf8")) as PlanInput;
    const r = await tailor({ jdPath: values.jd, plan, profilePath: values.profile, force: values.force });
    console.log(`Wrote ${r.dir} (${r.pages} page, checks passed, ${r.reworded} reworded, ${r.cuts.length} cut)`);
    console.log(`Read ${path.join(r.dir, "tailoring-notes.md")} before sending the PDF anywhere.`);
  })().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}

// The checks cannot catch a swapped qualifier in plain words, so the notes ask for a full read.
function coverNotes(l: NonNullable<Plan["coverLetter"]>): string {
  const terms = [...factTokens(l.paragraphs.join("\n\n"))];
  return `
## Cover letter (read all of it)
- Files: ${docFile("COVER_LETTER", "pdf")} (one page), ${docFile("COVER_LETTER", "md")} (plain text for pasting)
- Numbers and named terms in the letter, each checked against the profile: ${terms.length ? terms.join(", ") : "none"}
- JD terms the letter names that are not in the profile (mentions): ${l.mentions.length ? l.mentions.join(", ") : "none"}
- Check wording by hand for claims such as led versus supported, and for anything about years or scope.
`;
}
