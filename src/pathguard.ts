import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { getOutputRoot } from "./config.js";

const ALLOWED = ["bases", "applications"];
const RESERVED_DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])(\..*)?$/i;

function fail(requested: string, why: string): never {
  throw new Error(`PathGuard: ${why}: ${JSON.stringify(requested)}`);
}

// Lexical checks on the raw input, before any normalization can hide a trick.
function checkRaw(requested: string): void {
  if (requested.includes("\0")) fail(requested, "NUL byte");
  if (/^[\\/]{2}/.test(requested)) fail(requested, "UNC, device or extended-length paths are not allowed");
  // After an optional "C:\" prefix, any colon is an alternate data stream or a drive-relative path.
  if (requested.replace(/^[a-z]:[\\/]/i, "").includes(":")) fail(requested, "colon in path");
  for (const seg of requested.split(/[\\/]/)) {
    if (seg === "." || seg === "..") continue;
    if (/[. ]$/.test(seg)) fail(requested, "segment ends with dot or space");
    if (/~\d/.test(seg)) fail(requested, "8.3 short-name segment");
    // Reserved names open a device, not a file, even with an extension (CON.pdf).
    if (RESERVED_DEVICE.test(seg)) fail(requested, "reserved Windows device name");
  }
}

// True only if `target` is strictly inside <root>\bases or <root>\applications.
function isInsideAllowed(root: string, target: string): boolean {
  const rel = path.relative(root, target); // case-insensitive on win32
  if (path.isAbsolute(rel)) return false; // different drive
  const [first, second] = rel.split(path.sep);
  // second must exist: the allowed folder itself is not a valid target
  return ALLOWED.includes(first?.toLowerCase() ?? "") && second !== undefined;
}

// realpath of the deepest existing ancestor, with the not-yet-existing tail re-appended.
function realTarget(target: string): string {
  let existing = target;
  while (!existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) return target;
    existing = parent;
  }
  return path.join(realpathSync.native(existing), path.relative(existing, target));
}

export function resolveOutputPath(requested: string, root: string = getOutputRoot()): string {
  checkRaw(requested);
  const absRoot = path.resolve(root);
  const resolved = path.resolve(absRoot, requested);
  if (!isInsideAllowed(absRoot, resolved)) fail(requested, "outside bases/ and applications/");
  // A junction or symlink under bases/ must not lead out of the allowed folders.
  const realRoot = existsSync(absRoot) ? realpathSync.native(absRoot) : absRoot;
  if (!isInsideAllowed(realRoot, realTarget(resolved))) fail(requested, "resolves outside bases/ and applications/ via link");
  return resolved;
}
