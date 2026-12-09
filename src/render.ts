import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { resolveOutputPath } from "./pathguard.js";
import { findLeaks } from "./redact.js";
import type { Profile, Role, Track } from "./schema.js";
import type { Selected } from "./select.js";
import { headlineFor } from "./tracks.js";

const templateDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates");

export type BuildInput = {
  profile: Profile;
  track: Track;
  selected: Selected[];
  summary: string;
  photoDataUri: string | null;
  bannedTerms?: string[];
  headline?: string; // overrides the track headline, e.g. "Software Developer" on a general resume
};

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthYear = (ym: string) => {
  const [y, m] = ym.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
};

export const dateRange = (start: string, end?: string) => `${monthYear(start)} - ${end ? monthYear(end) : "Present"}`;

// One line per title held, newest first; a role without `titles`, or a track in `singleTitleTracks`, gets a single line.
export const titleLines = (role: Role, track?: Track) =>
  (role.titles && !(track && role.singleTitleTracks?.includes(track)) ? role.titles : [{ title: role.title, start: role.start, end: role.end }]).map((t) => ({ title: t.title, dates: dateRange(t.start, t.end) }));

// The note only fills in for missing title history, so it is not rendered when `titles` exist.
export const shownNote = (role: Role) => (role.titles ? undefined : role.note);

function rolesHtml(selected: Selected[], track: Track): string {
  return selected
    .map(({ role, bullets }) => {
      const items = [...(shownNote(role) ? [shownNote(role)!] : []), ...bullets.map((b) => b.text)];
      return `<div class="role">
<p class="where">${esc(role.company)} | ${esc(role.location)}</p>
${titleLines(role, track).map((t) => `<p class="title"><span class="t">${esc(t.title)}</span> | <span class="dates">${esc(t.dates)}</span></p>`).join("\n")}
<ul class="bullets">${items.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
</div>`;
    })
    .join("\n");
}

export function buildHtml({ profile, track, selected, summary, photoDataUri, bannedTerms = [], headline: headlineOverride }: BuildInput): string {
  const { contact } = profile;
  const [firstName = "", ...rest] = contact.name.trim().split(/\s+/);
  const headline = headlineOverride ?? headlineFor(track);
  const skills = profile.skills
    .filter((s) => !s.tracks || s.tracks.includes(track))
    .map((s) => ({ label: `${s.group}:`, items: s.items.join(", ") }));

  // Whole rendered text, not just bullets: selectBullets only checks bullets.
  const visible = [
    contact.name, headline, contact.location, contact.phone, contact.email, summary,
    ...selected.flatMap(({ role, bullets }) => [...titleLines(role, track).map((t) => t.title), role.company, role.location, shownNote(role) ?? "", ...bullets.map((b) => b.text)]),
    ...skills.flatMap((s) => [s.label, s.items]),
    ...profile.education.flatMap((e) => [e.degree, e.school, e.honors ?? ""]),
  ].join("\n");
  const [leak] = findLeaks(visible, bannedTerms);
  if (leak) throw new Error(`Leak: rendered text contains banned term "${leak}"`);

  const values: Record<string, string> = {
    title: esc(`${contact.name} - Resume`),
    css: readFileSync(path.join(templateDir, "resume.css"), "utf8"),
    firstName: esc(firstName),
    lastName: esc(rest.join(" ")),
    headline: esc(headline),
    location: esc(contact.location),
    phone: esc(contact.phone),
    email: esc(contact.email),
    summary: esc(summary),
    experience: rolesHtml(selected, track),
    skillRows: String(Math.ceil(skills.length / 2)),
    skills: skills
      .map((s) => `<li><b>${esc(s.label)}</b> ${esc(s.items)}</li>`)
      .join("\n"),
    education: profile.education
      .map(
        (e) => `<div class="edu">
<p class="degree">${esc(e.degree)}</p>
<p class="school">${esc(e.school)} | ${esc(monthYear(e.start))} &ndash; ${esc(monthYear(e.end))}</p>${e.honors ? `\n<p class="honors">${esc(e.honors)}</p>` : ""}
</div>`,
      )
      .join("\n"),
    photo: photoDataUri ? `<img class="photo" alt="" src="${esc(photoDataUri)}">` : "",
    pageClass: photoDataUri ? "" : "no-photo", // compact one-line header when there is no photo
  };
  // Single pass, so a "{{x}}" inside a profile value is never re-expanded.
  return readFileSync(path.join(templateDir, "resume.html"), "utf8").replace(/\{\{(\w+)\}\}/g, (m, k) => values[k] ?? m);
}

// Takes a browser so callers rendering many times (the page fitter) launch Chromium once.
export async function htmlToPdf(browser: Browser, html: string): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    await page.waitForLoadState("load");
    return await page.pdf({ format: "Letter", printBackground: true, preferCSSPageSize: true });
  } finally {
    await page.close();
  }
}

export async function renderPdf(html: string, requestedPath: string): Promise<string> {
  const outPath = resolveOutputPath(requestedPath); // throws before any browser starts
  const browser = await chromium.launch();
  try {
    const pdf = await htmlToPdf(browser, html);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, pdf);
  } finally {
    await browser.close();
  }
  return outPath;
}

// Draws the photo at 2x its ~1.3in display size so the PDF does not embed an 850 KB PNG.
// shortcut: the crop window is tuned to assets/headshot.png (face left of center); retune for a new photo.
export async function prepareHeadshot(photoPath: string): Promise<string | null> {
  if (!existsSync(photoPath)) {
    console.warn(`Warning: headshot not found at ${photoPath}; rendering without a photo.`);
    return null;
  }
  const ext = path.extname(photoPath).slice(1).toLowerCase().replace("jpg", "jpeg");
  const src = `data:image/${ext};base64,${readFileSync(photoPath).toString("base64")}`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    return await page.evaluate(async (s) => {
      const img = new Image();
      img.src = s;
      await img.decode();
      const size = 260;
      const side = Math.min(img.width, img.height) * 0.85;
      const sx = Math.min(Math.max(img.width * 0.47 - side / 2, 0), img.width - side);
      const sy = Math.min(Math.max(img.height * 0.45 - side / 2, 0), img.height - side);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      canvas.getContext("2d")!.drawImage(img, sx, sy, side, side, 0, 0, size, size);
      return canvas.toDataURL("image/jpeg", 0.85);
    }, src);
  } finally {
    await browser.close();
  }
}
