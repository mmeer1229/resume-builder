import { readFileSync } from "node:fs";
import type { Bullet } from "./schema.js";

// The only text a bullet may ever render as; null means never rendered.
export function renderableText(bullet: Bullet): string | null {
  if (bullet.disclosure === "public") return bullet.text;
  if (bullet.disclosure === "redact-client") return bullet.publicText ?? null;
  return null;
}

export function loadBannedTerms(path: string): string[] {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Letter/digit lookarounds instead of \b so terms ending in punctuation still match.
export function findLeaks(text: string, bannedTerms: string[]): string[] {
  return bannedTerms.filter((term) =>
    new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(term)}(?![\\p{L}\\p{N}])`, "iu").test(text),
  );
}
