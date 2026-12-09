import { chromium } from "playwright";
import { buildHtml, htmlToPdf } from "./render.js";
import { effectiveWeight, type Profile, type Track } from "./schema.js";
import { selectBullets, type Selected } from "./select.js";

export type Item = { id: string; text: string; weight: number };
export type Group<R extends { id: string }> = { role: R; bullets: Item[] };
export type Cut = { id: string; role: string; weight: number; text: string };

// OLS gets the space; everything else starts at 5.
export const CAPS = { ols: 10, emprise: 5 } as const;
export const MINS = { ols: 5, emprise: 2 } as const;
const OTHER_CAP = 5;
export const capsFor = (profile: Profile): Record<string, number> =>
  Object.fromEntries(profile.roles.map((r) => [r.id, CAPS[r.id as keyof typeof CAPS] ?? OTHER_CAP]));

// Each role's selected bullets for `track`, best first, carrying their effective weight in that track.
export function eligibleGroups(profile: Profile, track: Track, caps: Record<string, number>, bannedTerms: string[] = []) {
  const weight = new Map(profile.bullets.map((b) => [b.id, effectiveWeight(b, track)]));
  return selectBullets(profile, track, caps, bannedTerms).map(({ role, bullets }) => ({
    role,
    bullets: bullets.map((b) => ({ ...b, weight: weight.get(b.id)! })),
  }));
}

export async function fitSelection<R extends { id: string }>({
  eligible,
  pagesFor,
  caps,
  mins,
  label = "this track",
  overflowFor,
  maxPages = 1,
}: {
  eligible: Group<R>[]; // each role's bullets already in rankBullets order, best first (selectBullets does this)
  pagesFor: (selection: Group<R>[]) => Promise<number>;
  caps: Record<string, number>;
  mins: Record<string, number>;
  label?: string;
  overflowFor?: (selection: Group<R>[]) => Promise<number>; // approximate lines past the page, for the error only
  maxPages?: number; // 1 for the bases and most applications; 2 for a two-page resume
}): Promise<{ selected: Group<R>[]; cuts: Cut[]; pages: number }> {
  const groups = eligible.map((g) => ({ role: g.role, bullets: g.bullets.slice(0, caps[g.role.id] ?? Infinity) }));
  const view = () => groups.filter((g) => g.bullets.length).map((g) => ({ role: g.role, bullets: [...g.bullets] }));
  const cuts: Cut[] = [];

  for (;;) {
    const pages = await pagesFor(view());
    if (pages <= maxPages) return { selected: view(), cuts, pages };

    // Lowest weight in the whole selection goes first; on a tie the role with the smaller cap (less emphasis).
    let victim: (typeof groups)[number] | undefined;
    for (const g of groups) {
      if (g.bullets.length <= (mins[g.role.id] ?? 0)) continue;
      const w = g.bullets.at(-1)!.weight;
      const vw = victim?.bullets.at(-1)!.weight ?? Infinity;
      if (w < vw || (w === vw && (caps[g.role.id] ?? Infinity) < (caps[victim!.role.id] ?? Infinity))) victim = g;
    }
    if (!victim) {
      const lines = overflowFor ? Math.ceil(await overflowFor(view())) : null;
      const floor = Object.entries(mins).map(([r, n]) => `${r} ${n}`).join(", ");
      throw new Error(
        `Cannot fit ${label} on one page even at the minimum bullets per role (${floor}): ` +
          (lines === null ? `still ${pages} pages` : `overflows by about ${lines} line${lines === 1 ? "" : "s"}`) +
          ". Shorten the summary, skills or bullets, or lower a minimum.",
      );
    }
    const b = victim.bullets.pop()!;
    cuts.push({ id: b.id, role: victim.role.id, weight: b.weight, text: b.text });
  }
}

// Chromium's PDFs keep page dictionaries uncompressed; the CLI re-confirms the final file with pdfinfo.
export const countPages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

const PAGE_PX = 1056; // Letter at 96 dpi
const LINE_PX = 16; // bullet line height: 9.6pt * 1.25

export async function fitToOnePage(opts: {
  profile: Profile;
  track: Track;
  summary: string;
  photoDataUri: string | null;
  bannedTerms?: string[];
  caps?: Record<string, number>;
  mins?: Record<string, number>;
}): Promise<{ selected: Selected[]; cuts: Cut[]; pages: number }> {
  const { profile, track, summary, photoDataUri, bannedTerms = [] } = opts;
  const caps = opts.caps ?? capsFor(profile);
  const mins = opts.mins ?? MINS;
  const eligible = eligibleGroups(profile, track, caps, bannedTerms);
  const html = (sel: Selected[]) => buildHtml({ profile, track, selected: sel, summary, photoDataUri, bannedTerms });

  const browser = await chromium.launch();
  try {
    const result = await fitSelection({
      eligible,
      caps,
      mins,
      label: `track ${track}`,
      pagesFor: async (sel) => countPages(await htmlToPdf(browser, html(sel))),
      overflowFor: async (sel) => {
        const page = await browser.newPage({ viewport: { width: 816, height: PAGE_PX } });
        try {
          await page.emulateMedia({ media: "print" });
          await page.setContent(html(sel));
          const h = await page.evaluate(() => document.querySelector("main")!.getBoundingClientRect().height);
          return (h - PAGE_PX) / LINE_PX;
        } finally {
          await page.close();
        }
      },
    });
    return result;
  } finally {
    await browser.close();
  }
}
