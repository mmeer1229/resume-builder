import { findLeaks, renderableText } from "./redact.js";
import { effectiveWeight, type Profile, type Role, type Track } from "./schema.js";

export type Selected = { role: Role; bullets: Array<{ id: string; text: string }> };

// Effective weight in `track` desc, then fewer tracks (more specific), then profile order (Array.sort is stable).
export const rankBullets = <B extends { weight: number; trackWeights?: Record<string, number>; tracks: readonly unknown[] }>(
  bullets: readonly B[],
  track?: Track,
): B[] =>
  [...bullets].sort((a, b) => effectiveWeight(b, track) - effectiveWeight(a, track) || a.tracks.length - b.tracks.length);

export function selectBullets(
  profile: Profile,
  track: Track,
  budget: number | Record<string, number>,
  bannedTerms: string[] = [],
): Selected[] {
  return profile.roles.flatMap((role) => {
    const cap = typeof budget === "number" ? budget : (budget[role.id] ?? Infinity);
    const bullets = rankBullets(
      profile.bullets.filter((b) => b.role === role.id && b.tracks.includes(track) && b.disclosure !== "internal-only"),
      track,
    )
      .slice(0, cap)
      .map((b) => {
        const text = renderableText(b) as string;
        const [leak] = findLeaks(text, bannedTerms);
        if (leak) throw new Error(`Leak: bullet "${b.id}" contains banned term "${leak}"`);
        return { id: b.id, text };
      });
    return bullets.length ? [{ role, bullets }] : [];
  });
}
