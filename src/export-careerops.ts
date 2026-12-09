import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findLeaks, loadBannedTerms, renderableText } from "./redact.js";
import { dateRange, titleLines } from "./render.js";
import type { Profile } from "./schema.js";
import { renderSummary, yearsOfExperience } from "./summary.js";
import { loadProfile, validateFile } from "./validate.js";

// The full shareable profile for career-ops to score jobs against: every bullet that may render
// (public or redacted wording; internal-only never), not one track's one-page selection.
export function buildCvMd(profile: Profile, bannedTerms: string[], now: Date): string {
  const { contact } = profile;
  const years = yearsOfExperience(profile.roles.map((r) => r.start).sort()[0] ?? "", now);
  const roles = profile.roles.map((r) => {
    const bullets = profile.bullets.filter((b) => b.role === r.id).map(renderableText).filter((t): t is string => t !== null);
    const titles = titleLines(r).map((t) => `**${t.title}**\n${t.dates}`).join("\n\n");
    return `### ${r.company} -- ${r.location}\n\n${titles}\n\n${bullets.map((t) => `- ${t}`).join("\n")}`;
  });
  const md = `<!-- Generated from profile.yml by resume-builder. Edit the profile, not this file. -->
# CV -- ${contact.name}

**Location:** ${contact.location}
**Email:** ${contact.email}
**Phone:** ${contact.phone}

## Professional Summary

${renderSummary(profile.summaries["dev-mgr"], years)}

Also targeting IT management and software consulting roles.

## Work Experience

${roles.join("\n\n")}

## Education

${profile.education.map((e) => `- ${e.degree}, ${e.school} (${dateRange(e.start, e.end)})${e.honors ? `. ${e.honors}` : ""}`).join("\n")}

## Skills

${profile.skills.map((s) => `- **${s.group}:** ${s.items.join(", ")}`).join("\n")}
`;
  const [leak] = findLeaks(md, bannedTerms);
  if (leak) throw new Error(`Leak: cv.md contains banned term "${leak}"`);
  return md;
}

export function exportCareerOps(opts: { profilePath?: string; careerOpsDir?: string; bannedPath?: string; now?: Date }): string {
  const { profilePath = "profile/profile.yml", bannedPath = "profile/banned-terms.txt", now = new Date() } = opts;
  const dir = path.resolve(opts.careerOpsDir ?? path.join("..", "career-ops"));
  const pkg = path.join(dir, "package.json");
  if (!existsSync(pkg) || JSON.parse(readFileSync(pkg, "utf8")).name !== "career-ops") throw new Error(`${dir} is not a career-ops checkout`);
  const errors = validateFile(profilePath);
  if (errors.length) throw new Error(`Invalid profile:\n${errors.join("\n")}`);
  const md = buildCvMd(loadProfile(profilePath), loadBannedTerms(bannedPath), now);
  const out = path.join(dir, "cv.md");
  writeFileSync(out, md);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(`Wrote ${exportCareerOps({ careerOpsDir: process.argv[2] })}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
