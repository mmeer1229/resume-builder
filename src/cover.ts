import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { factTokens, missing } from "./factcheck.js";
import { findLeaks, renderableText } from "./redact.js";
import { monthYear, titleLines } from "./render.js";
import type { Profile } from "./schema.js";
import { renderSummary, yearsOfExperience } from "./summary.js";

const templateDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export type CoverContext = { profile: Profile; company: string; role: string; mentions: string[]; asOf: Date; bannedTerms?: string[] };

// Numbers and capitalized terms in the letter must come from the profile's shareable text, the target
// company and role, or the plan's `mentions` (JD terms the letter names, such as a tool it says it is learning).
// Plain lowercase words are free, so a human still reads the whole letter for qualifier swaps.
export function coverProblems(paragraphs: string[], ctx: CoverContext): string[] {
  const { profile, asOf } = ctx;
  const years = yearsOfExperience(profile.roles.map((r) => r.start).sort()[0] ?? "", asOf);
  const vocab = new Set<string>(["i", "i'm", "i've", "i'd", "i'll", String(years), `${years}+`]);
  const add = (s: string) => factTokens(s, true).forEach((t) => vocab.add(t));
  for (const b of profile.bullets) add(renderableText(b) ?? "");
  for (const r of profile.roles) [...titleLines(r).map((t) => t.title), r.company, r.location].forEach(add);
  for (const g of profile.skills) [g.group, ...g.items].forEach(add);
  for (const e of profile.education) [e.degree, e.school, e.honors ?? ""].forEach(add);
  for (const s of Object.values(profile.summaries)) add(renderSummary(s, years));
  [profile.contact.name, profile.contact.location, ctx.company, ctx.role, ...ctx.mentions].forEach(add);

  const text = paragraphs.join("\n\n");
  const problems: string[] = [];
  const extra = missing(factTokens(text), vocab);
  if (extra.length) problems.push(`cover letter has terms the profile does not support: ${extra.join(", ")} (remove them, or list a JD term in coverLetter.mentions)`);
  for (const m of text.matchAll(/(\d+)\s*\+?\s*years?\b/gi)) {
    if (Number(m[1]) !== years) problems.push(`cover letter says ${m[1]} years, expected ${years}`);
  }
  if (/digital advisor/i.test(text)) problems.push('cover letter must not use "Digital Advisor"');
  for (const leak of findLeaks(text, ctx.bannedTerms ?? [])) problems.push(`cover letter contains banned term "${leak}"`);
  return problems;
}

export function coverHtml(a: { profile: Profile; company: string; role: string; paragraphs: string[]; greeting: string; asOf: Date }): string {
  const { contact } = a.profile;
  const [first = "", ...rest] = contact.name.trim().split(/\s+/);
  const values: Record<string, string> = {
    title: esc(`${contact.name} - Cover Letter`),
    css: readFileSync(path.join(templateDir, "resume.css"), "utf8"),
    firstName: esc(first),
    lastName: esc(rest.join(" ")),
    name: esc(contact.name),
    location: esc(contact.location),
    phone: esc(contact.phone),
    email: esc(contact.email),
    date: esc(monthYear(a.asOf.toISOString().slice(0, 7))),
    role: esc(a.role),
    company: esc(a.company),
    greeting: esc(a.greeting),
    paragraphs: a.paragraphs.map((p) => `  <p>${esc(p)}</p>`).join("\n"),
  };
  return readFileSync(path.join(templateDir, "cover.html"), "utf8").replace(/\{\{(\w+)\}\}/g, (m, k) => values[k] ?? m);
}

export const coverMarkdown = (a: { name: string; greeting: string; paragraphs: string[] }) =>
  `${a.greeting}\n\n${a.paragraphs.join("\n\n")}\n\nSincerely,\n${a.name}\n`;
