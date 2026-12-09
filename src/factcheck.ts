import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { monthYear, shownNote, titleLines } from "./render.js";
import { renderableText } from "./redact.js";
import { trackSchema, type Profile, type Role, type Track } from "./schema.js";
import { renderSummary, yearsOfExperience } from "./summary.js";
import { headlineFor, TRACKS } from "./tracks.js";
import { loadProfile } from "./validate.js";

export type FactCheckResult = { ok: boolean; problems: string[] };
export type SourceIds = Record<string, string | string[]>;

// ---------- HTML -> structured claims ----------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ndash: "–", mdash: "—", nbsp: " " };
const decode = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, hex, dec, name) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (ENTITIES[name.toLowerCase()] ?? m),
  );
const text = (html: string) => decode(html.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
const first = (html: string, re: RegExp) => text(html.match(re)?.[1] ?? "");
const all = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1] ?? "");

export type Claims = {
  name: string;
  headline: string;
  location: string;
  phone: string;
  email: string;
  summary: string;
  roles: Array<{ titles: Array<{ title: string; dates: string }>; company: string; location: string; items: string[] }>;
  skills: Array<{ label: string; items: string[] }>;
  education: Array<{ degree: string; school: string; dates: string; honors: string }>;
  bodyText: string;
};

// shortcut: a regex reader for the exact markup templates/resume.html + render.ts emit; upgrade to a real parser if the template changes shape.
export function extractClaims(html: string): Claims {
  const contactLines = all(html.match(/<div class="contact">([\s\S]*?)<\/div>/)?.[1] ?? "", /<p>([\s\S]*?)<\/p>/g).map(text);
  const [headline = "", location = ""] = splitOnce(contactLines[0] ?? "", " | ");
  const [phone = "", email = ""] = splitOnce(contactLines[1] ?? "", " | ");
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;

  return {
    name: text(`${first(html, /<span class="first">([\s\S]*?)<\/span>/)} ${first(html, /<span class="last">([\s\S]*?)<\/span>/)}`),
    headline,
    location,
    phone,
    email,
    summary: first(html, /<p class="summary">([\s\S]*?)<\/p>/),
    roles: all(html, /<div class="role">([\s\S]*?)<\/div>/g).map((r) => {
      const [company = "", ...loc] = splitOnce(first(r, /<p class="where">([\s\S]*?)<\/p>/), " | ");
      return {
        titles: all(r, /<p class="title">([\s\S]*?)<\/p>/g).map((t) => ({
          title: first(t, /<span class="t">([\s\S]*?)<\/span>/),
          dates: first(t, /<span class="dates">([\s\S]*?)<\/span>/),
        })),
        company,
        location: loc.join(" | "),
        items: all(r, /<li>([\s\S]*?)<\/li>/g).map(text),
      };
    }),
    skills: all(html.match(/<ul class="skills"[^>]*>([\s\S]*?)<\/ul>/)?.[1] ?? "", /<li>([\s\S]*?)<\/li>/g).map((li) => {
      const label = first(li, /<b>([\s\S]*?)<\/b>/);
      const rest = text(li.replace(/<b>[\s\S]*?<\/b>/, ""));
      return { label, items: rest ? rest.split(", ") : [] };
    }),
    education: all(html, /<div class="edu">([\s\S]*?)<\/div>/g).map((e) => {
      const [school = "", dates = ""] = splitOnce(first(e, /<p class="school">([\s\S]*?)<\/p>/), " | ", true);
      return { degree: first(e, /<p class="degree">([\s\S]*?)<\/p>/), school, dates, honors: first(e, /<p class="honors">([\s\S]*?)<\/p>/) };
    }),
    bodyText: text(body.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")),
  };
}

function splitOnce(s: string, sep: string, last = false): string[] {
  const i = last ? s.lastIndexOf(sep) : s.indexOf(sep);
  return i < 0 ? [s] : [s.slice(0, i), s.slice(i + sep.length)];
}

// ---------- fact tokens ----------

const norm = (s: string) => s.replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, million: 1e6, dozen: 12,
};
// Sentence-opening verbs/function words that are capitalized only because of position.
const FREE_OPENERS = new Set(
  ("a an the and with for from by on in at to of as now each all our led ran set cut won built drove wrote took made grew sent " +
    "taught kept held began sold spent brought bought chose gave got shipped put saw met rebuilt overhauled " +
    "that this these those when while through because since after before i we my it its there also then so but if over into about across during both every").split(" "),
);

const NUMBER_RE = /\$?\d+(?:[.,]\d+)*(?:%|\+|[KMB]\b)?/gi;
export const numbersIn = (s: string): string[] => (s.match(NUMBER_RE) ?? []).map((n) => n.toLowerCase().replace(/[.,]$/, ""));

// Plural/possessive folding so "APIs" matches "API".
const fold = (t: string) => {
  const u = t.replace(/'s$/, "");
  return /^[a-z]{4,}$/.test(u) ? u.replace(/s$/, "") : u;
};

/**
 * Terms a reword must not invent: numbers (digits and spelled out), words with capitals
 * after the first letter or capitalized mid-sentence (tools, products, acronyms), hyphenated
 * terms and quoted terms. Plain lowercase words are free.
 * keepOpeners: also keep sentence-initial capitalized words (use for the source side).
 */
export function factTokens(s: string, keepOpeners = false): Set<string> {
  const out = new Set<string>(numbersIn(s));
  for (const [, q] of s.matchAll(/["“]([^"”]+)["”]/g)) out.add(norm(q ?? ""));
  const raws = s.split(/[\s/—–]+/);
  raws.forEach((raw, i) => {
    const w = raw.replace(/^[^\p{L}\p{N}$]+|[^\p{L}\p{N}%+]+$/gu, "");
    if (!/[\p{L}\p{N}]/u.test(w)) return;
    const opener = i === 0 || /[.!?:;]$/.test(raws[i - 1] ?? "");
    const parts = w.split("-");
    if (parts.length > 1) out.add(norm(w));
    for (const part of parts) {
      const lower = norm(part);
      const num = NUMBER_WORDS[lower];
      if (num !== undefined) out.add(String(num));
      const innerCaps = /\p{Lu}/u.test(part.slice(1));
      const positional = opener && !keepOpeners && (FREE_OPENERS.has(lower) || /(ed|ing)$/.test(lower));
      const midCap = /^\p{Lu}/u.test(part) && !positional;
      if (innerCaps || midCap) out.add(lower);
    }
  });
  return out;
}

export const missing = (tokens: Set<string>, vocab: Set<string>) => {
  const known = new Set([...vocab].map(fold));
  return [...tokens].filter((t) => !known.has(fold(t)));
};

// ---------- the check ----------

export function factCheck(opts: {
  html: string;
  profile: Profile;
  track: Track;
  sourceIds?: SourceIds;
  asOf?: Date;
  headline?: string; // a plan headline in place of the track headline
}): FactCheckResult {
  const { html, profile, track } = opts;
  const problems: string[] = [];
  const bad = (m: string) => problems.push(m);
  const same = (what: string, got: string, want: string) => {
    if (norm(got) !== norm(want)) bad(`${what} "${got}" does not match profile "${want}"`);
  };

  const claims = extractClaims(html);
  const years = yearsOfExperience(profile.roles.map((r) => r.start).sort()[0] ?? "", opts.asOf ?? new Date());
  const sources = new Map(Object.entries(opts.sourceIds ?? {}).map(([k, v]) => [norm(k), v]));

  // Contact
  const { contact } = profile;
  same("name", claims.name, contact.name);
  if (opts.headline === undefined) same("headline", claims.headline, headlineFor(track));
  else {
    same("headline", claims.headline, opts.headline);
    // A plan headline may only drop words: each must come from a track headline or a real title, so it adds no claim.
    const allowed = new Set([...TRACKS.map(headlineFor), ...profile.roles.flatMap((r) => titleLines(r).map((t) => t.title))].flatMap((s) => norm(s).split(/[\s,/&|]+/)));
    const extra = norm(opts.headline).split(/[\s,/&|]+/).filter((w) => w && !allowed.has(w));
    if (extra.length) bad(`headline "${opts.headline}" has words no track headline or title supports: ${extra.join(", ")}`);
  }
  same("location", claims.location, contact.location);
  same("phone", claims.phone, contact.phone);
  same("email", claims.email, contact.email);

  // Summary
  if (!claims.summary) bad("summary not found");
  else if (norm(claims.summary) !== norm(renderSummary(profile.summaries[track], years))) {
    const vocab = new Set<string>([String(years), `${years}+`]);
    const add = (s: string) => factTokens(s, true).forEach((t) => vocab.add(t));
    for (const b of profile.bullets) if (b.tracks.includes(track)) add(renderableText(b) ?? "");
    for (const r of profile.roles) [...titleLines(r).map((t) => t.title), r.company].forEach(add);
    for (const g of profile.skills) if (!g.tracks || g.tracks.includes(track)) [g.group, ...g.items].forEach(add);
    const extra = missing(factTokens(claims.summary), vocab);
    if (extra.length) bad(`summary has unsupported terms: ${extra.join(", ")} (years of experience must be ${years})`);
  }
  // Pinned separately: the generic number check accepts any digit that appears elsewhere in the profile.
  for (const m of claims.summary.matchAll(/(\d+)\s*\+?\s*years?\b/gi)) {
    if (Number(m[1]) !== years) bad(`summary says ${m[1]} years of experience, expected ${years}`);
  }

  // Roles and bullets
  if (!claims.roles.length) bad("no roles found");
  for (const r of claims.roles) {
    const role = profile.roles.find((p) => norm(p.company) === norm(r.company));
    if (!role) {
      bad(`unknown company "${r.company}"`);
      continue;
    }
    same(`location at ${role.company}`, r.location, role.location);
    // Every rendered title line must be a real one, in order; an extra or missing line fails too.
    const want = titleLines(role, track);
    if (r.titles.length !== want.length) bad(`${r.titles.length} title line(s) at ${role.company}, profile has ${want.length}`);
    r.titles.forEach((t, i) => {
      const w = want[i] ?? { title: "(none)", dates: "(none)" };
      same(`role title at ${role.company}`, t.title, w.title);
      same(`dates at ${role.company}`, t.dates, w.dates);
    });
    const note = shownNote(role);
    checkBullets(role, note ? r.items.slice(1) : r.items, note, note ? r.items[0] : undefined);
  }

  function checkBullets(role: Role, bullets: string[], note: string | undefined, noteItem: string | undefined) {
    if (note && norm(noteItem ?? "") !== norm(note)) bad(`first item at ${role.company} "${noteItem ?? ""}" does not match role note "${note}"`);
    const inRole = profile.bullets.filter((b) => b.role === role.id);
    const allowed = new Set(inRole.map((b) => renderableText(b)).filter((t): t is string => t !== null).map(norm));
    // Private wording of internal-only and redacted bullets must never reach the page.
    const forbidden = new Set(inRole.filter((b) => b.disclosure !== "public").map((b) => norm(b.text)));

    for (const bullet of bullets) {
      const key = norm(bullet);
      if (allowed.has(key)) continue;
      const label = `bullet at ${role.company} "${bullet}"`;
      if (forbidden.has(key)) {
        bad(`${label} is internal-only or unredacted and must never render`);
        continue;
      }
      const declared = sources.get(key);
      if (declared === undefined) {
        bad(`unsupported bullet, no sourceIds entry: ${label}`);
        continue;
      }
      const vocab = new Set<string>();
      let usable = true;
      for (const id of [declared].flat()) {
        const src = inRole.find((b) => b.id === id);
        const srcText = src && renderableText(src);
        if (!srcText) {
          bad(`${label}: source "${id}" is not a renderable bullet of ${role.company}`);
          usable = false;
        } else factTokens(srcText, true).forEach((t) => vocab.add(t));
      }
      const extra = usable ? missing(factTokens(bullet), vocab) : [];
      if (extra.length) bad(`${label} adds terms not in its source: ${extra.join(", ")}`);
    }
  }

  // Skills
  const groups = profile.skills.filter((g) => !g.tracks || g.tracks.includes(track));
  for (const s of claims.skills) {
    const group = groups.find((g) => norm(`${g.group}:`) === norm(s.label));
    if (!group) {
      bad(`skill group "${s.label}" is not in the profile for this track`);
      continue;
    }
    const items = new Set(group.items.map(norm));
    for (const item of s.items) if (!items.has(norm(item))) bad(`skill "${item}" is not in profile group "${group.group}"`);
  }

  // Education
  for (const e of claims.education) {
    const edu = profile.education.find((p) => norm(p.school) === norm(e.school));
    if (!edu) {
      bad(`unknown school "${e.school}"`);
      continue;
    }
    same(`degree at ${edu.school}`, e.degree, edu.degree);
    same(`dates at ${edu.school}`, e.dates, `${monthYear(edu.start)} – ${monthYear(edu.end)}`);
    if (e.honors) same(`honors at ${edu.school}`, e.honors, edu.honors ?? "");
  }

  // Catch-all: any number anywhere on the page must exist in the renderable profile text.
  const known = new Set<string>([String(years), `${years}+`]);
  const profileStrings = [
    ...Object.values(contact),
    ...Object.values(profile.summaries),
    ...profile.roles.flatMap((r) => [r.title, r.company, r.location, r.start, r.end ?? "", r.note ?? "", ...(r.titles ?? []).flatMap((t) => [t.title, t.start, t.end ?? ""])]),
    ...profile.bullets.map((b) => renderableText(b) ?? ""),
    ...profile.skills.flatMap((g) => [g.group, ...g.items]),
    ...profile.education.flatMap((e) => [e.school, e.degree, e.start, e.end, e.honors ?? ""]),
  ];
  profileStrings.forEach((s) => numbersIn(s).forEach((n) => known.add(n)));
  for (const n of new Set(numbersIn(claims.bodyText))) if (!known.has(n)) bad(`number "${n}" does not appear in the profile`);

  return { ok: problems.length === 0, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    options: { track: { type: "string" }, profile: { type: "string" } },
    allowPositionals: true,
  });
  try {
    const [htmlPath] = positionals;
    if (!htmlPath) throw new Error("Usage: npm run factcheck -- <resume.html> --track <track> [--profile path]");
    const track = trackSchema.parse(values.track);
    const profile = loadProfile(values.profile ?? "profile/profile.yml");
    const { ok, problems } = factCheck({ html: readFileSync(htmlPath, "utf8"), profile, track });
    console.log(ok ? "PASS" : `FAIL\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exit(ok ? 0 : 1);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
