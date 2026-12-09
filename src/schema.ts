import { z } from "zod";

export const TRACKS = ["dev-mgr", "it-mgr", "consulting"] as const;
export const trackSchema = z.enum(TRACKS);

const kebabId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be kebab-case");
const yearMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "must be YYYY-MM");
const nonBlank = z.string().refine((s) => s.trim() !== "", "must not be blank");

const contactSchema = z.object({
  name: nonBlank,
  phone: nonBlank,
  email: nonBlank,
  location: nonBlank,
  photo: z.string().optional(),
});

const titleSchema = z.object({ title: nonBlank, start: yearMonth, end: yearMonth.optional() });

const roleSchema = z.object({
  id: kebabId,
  company: nonBlank,
  title: nonBlank,
  location: nonBlank,
  start: yearMonth,
  end: yearMonth.optional(),
  note: z.string().optional(),
  titles: z.array(titleSchema).min(1).optional(), // newest first
  singleTitleTracks: z.array(trackSchema).optional(), // tracks that show only the current `title` with the full tenure
});

const bulletSchema = z
  .object({
    id: kebabId,
    role: kebabId,
    text: nonBlank,
    publicText: z.string().optional(),
    tracks: z.array(trackSchema).min(1),
    weight: z.number().int().min(1).max(5),
    trackWeights: z.record(z.string(), z.number().int().min(1).max(5)).optional(),
    disclosure: z.enum(["public", "redact-client", "internal-only"]),
    source: nonBlank,
  })
  .superRefine((b, ctx) => {
    for (const k of Object.keys(b.trackWeights ?? {})) {
      const msg = !(TRACKS as readonly string[]).includes(k) ? `unknown track "${k}"` : !(b.tracks as string[]).includes(k) ? `track "${k}" is not in this bullet's tracks` : "";
      if (msg) ctx.addIssue({ code: "custom", path: ["trackWeights", k], message: msg });
    }
    if (b.disclosure === "redact-client" && !b.publicText?.trim()) {
      ctx.addIssue({ code: "custom", path: ["publicText"], message: "required (non-blank) when disclosure is redact-client" });
    }
    if (b.disclosure !== "redact-client" && b.publicText !== undefined) {
      ctx.addIssue({ code: "custom", path: ["publicText"], message: "only allowed when disclosure is redact-client" });
    }
  });

const skillSchema = z.object({
  group: nonBlank,
  items: z.array(nonBlank),
  tracks: z.array(trackSchema).optional(),
});

const educationSchema = z.object({
  school: nonBlank,
  degree: nonBlank,
  start: yearMonth,
  end: yearMonth,
  honors: z.string().optional(),
});

export const profileSchema = z
  .object({
    contact: contactSchema,
    summaries: z.object({ "dev-mgr": nonBlank, "it-mgr": nonBlank, consulting: nonBlank }),
    roles: z.array(roleSchema),
    bullets: z.array(bulletSchema),
    skills: z.array(skillSchema),
    education: z.array(educationSchema),
  })
  .superRefine((p, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });

    const roleIds = new Set<string>();
    p.roles.forEach((r, i) => {
      if (roleIds.has(r.id)) issue(["roles", i, "id"], "duplicate role id");
      roleIds.add(r.id);
      if (/digital advisor/i.test(r.title)) issue(["roles", i, "title"], 'must not contain "Digital Advisor"');
      const t = r.titles;
      if (!t?.length) return;
      const bad = (j: number, m: string) => issue(["roles", i, "titles", j], m);
      t.forEach((e, j) => {
        if (/digital advisor/i.test(e.title)) issue(["roles", i, "titles", j, "title"], 'must not contain "Digital Advisor"');
        if (e.end !== undefined && e.end < e.start) bad(j, "end is before start");
        const newer = t[j - 1];
        if (newer && e.end !== newer.start) bad(j, `end must equal the next-newer title's start (${newer.start})`);
      });
      if (t[0]!.title !== r.title) bad(0, "must equal the role title");
      if (t[0]!.end !== r.end) bad(0, "end must equal the role end (omit both for a current role)");
      if (t.at(-1)!.start !== r.start) bad(t.length - 1, "start must equal the role start");
    });

    const bulletIds = new Set<string>();
    p.bullets.forEach((b, i) => {
      if (bulletIds.has(b.id)) issue(["bullets", i, "id"], "duplicate bullet id");
      bulletIds.add(b.id);
      if (!roleIds.has(b.role)) issue(["bullets", i, "role"], `unknown role "${b.role}"`);
    });
  });

// A bullet's weight in one track: its override if it has one, else the base weight.
export const effectiveWeight = (b: { weight: number; trackWeights?: Record<string, number> }, track?: string): number =>
  (track === undefined ? undefined : b.trackWeights?.[track]) ?? b.weight;

export type Profile = z.infer<typeof profileSchema>;
export type Bullet = Profile["bullets"][number];
export type Role = Profile["roles"][number];
export type Track = z.infer<typeof trackSchema>;
export type Disclosure = Bullet["disclosure"];
