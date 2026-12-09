import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { profileSchema, type Profile } from "./schema.js";

export function loadProfile(path: string): Profile {
  return profileSchema.parse(parse(readFileSync(path, "utf8")));
}

// Prefix issues under bullets[i] / roles[i] with the item's id so the author can find it.
function label(raw: any, path: PropertyKey[]): string {
  const [section, index] = path;
  const item = (section === "bullets" || section === "roles") && typeof index === "number" ? raw?.[section]?.[index] : undefined;
  const where = path.map(String).join(".");
  return item?.id ? `${section === "bullets" ? "bullet" : "role"} "${item.id}" (${where})` : where;
}

export function validateData(raw: unknown): string[] {
  const result = profileSchema.safeParse(raw);
  if (result.success) return [];
  return result.error.issues.map((i) => `${label(raw, i.path)}: ${i.message}`);
}

export function validateFile(path: string): string[] {
  try {
    return validateData(parse(readFileSync(path, "utf8")));
  } catch (e) {
    return [`${path}: ${e instanceof Error ? e.message : String(e)}`];
  }
}

function main(path: string) {
  const errors = validateFile(path);
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  const profile = loadProfile(path);
  console.log(`OK: ${profile.bullets.length} bullets, ${profile.roles.length} roles`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2] ?? "profile/profile.yml");
