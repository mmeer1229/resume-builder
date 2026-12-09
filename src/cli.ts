import { parseArgs } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkPdf } from "./atscheck.js";
import { factCheck } from "./factcheck.js";
import { docFile } from "./folders.js";
import { fitToOnePage, type Cut } from "./fit.js";
import { loadBannedTerms } from "./redact.js";
import { buildHtml, prepareHeadshot, renderPdf } from "./render.js";
import { TRACKS, trackSchema } from "./schema.js";
import { selectBullets } from "./select.js";
import { renderSummary, yearsOfExperience } from "./summary.js";
import { headlineFor } from "./tracks.js";
import { loadProfile, validateFile } from "./validate.js";

// No budget: trim to one page and report the cuts. An explicit budget keeps the old fixed behavior.
export async function buildBase(opts: { track: string; profilePath: string; budget?: number; bannedPath?: string }): Promise<string> {
  const track = trackSchema.parse(opts.track);
  const errors = validateFile(opts.profilePath);
  if (errors.length) throw new Error(`Invalid profile:\n${errors.join("\n")}`);
  const profile = loadProfile(opts.profilePath);
  const bannedTerms = loadBannedTerms(opts.bannedPath ?? "profile/banned-terms.txt");

  const earliest = profile.roles.map((r) => r.start).sort()[0] ?? "";
  const summary = renderSummary(profile.summaries[track], yearsOfExperience(earliest, new Date()));
  const photoDataUri = profile.contact.photo ? await prepareHeadshot(path.resolve(profile.contact.photo)) : null;

  let selected;
  let cuts: Cut[] = [];
  if (opts.budget === undefined) ({ selected, cuts } = await fitToOnePage({ profile, track, summary, photoDataUri, bannedTerms }));
  else selected = selectBullets(profile, track, opts.budget, bannedTerms);

  const html = buildHtml({ profile, track, selected, summary, photoDataUri, bannedTerms });
  const facts = factCheck({ html, profile, track });
  if (!facts.ok) throw new Error(`Fact check failed for ${track}:\n${facts.problems.map((p) => `  - ${p}`).join("\n")}`);
  const out = await renderPdf(html, path.join("bases", docFile("RESUME_" + track, "pdf")));

  const expectedSequence = [profile.contact.name, headlineFor(track), summary, ...selected.flatMap((s) => s.bullets.map((b) => b.text))];
  const check = checkPdf(out, { expectedSequence });
  if (!check.ok) throw new Error(`ATS check failed for ${out}:\n${check.problems.map((p) => `  - ${p}`).join("\n")}`);

  console.log(`Wrote ${out} (${check.pages} page, ATS check passed)`);
  for (const { role, bullets } of selected) console.log(`  ${role.id}: ${bullets.length} bullets`);
  console.log(`  cut: ${cuts.length}`);
  for (const c of cuts) console.log(`    ${c.id} (weight ${c.weight}, ${c.role}): ${c.text.slice(0, 70)}`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { track: { type: "string" }, all: { type: "boolean" }, profile: { type: "string" }, budget: { type: "string" } },
  });
  const profilePath = values.profile ?? "profile/profile.yml";
  const budget = values.budget === undefined ? undefined : Number(values.budget);
  (async () => {
    for (const track of values.all ? TRACKS : [values.track ?? ""]) await buildBase({ track, profilePath, budget });
  })().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
