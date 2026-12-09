import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OUTPUT_ROOT_DEFAULT, getOutputRoot } from "../src/config.js";
import { resolveOutputPath } from "../src/pathguard.js";

let root: string;
let outside: string;

beforeAll(() => {
  const base = mkdtempSync(path.join(tmpdir(), "pathguard-"));
  root = path.join(base, "root");
  outside = path.join(base, "outside");
  for (const d of ["bases", "applications", "OLS"]) mkdirSync(path.join(root, d), { recursive: true });
  mkdirSync(outside);
});

afterAll(() => rmSync(path.dirname(root), { recursive: true, force: true }));

const bad = (p: string) => expect(() => resolveOutputPath(p, root)).toThrow(/^PathGuard:/);

describe("config", () => {
  it("defaults the output root", () => {
    const saved = process.env.OUTPUT_ROOT;
    delete process.env.OUTPUT_ROOT;
    expect(getOutputRoot()).toBe(OUTPUT_ROOT_DEFAULT);
    process.env.OUTPUT_ROOT = "X:\\custom";
    expect(getOutputRoot()).toBe("X:\\custom");
    if (saved === undefined) delete process.env.OUTPUT_ROOT;
    else process.env.OUTPUT_ROOT = saved;
  });
});

describe("resolveOutputPath accepts", () => {
  it("relative file in bases", () => {
    expect(resolveOutputPath("bases\\dev-mgr.pdf", root)).toBe(path.join(root, "bases", "dev-mgr.pdf"));
  });
  it("forward slashes and subfolders in applications", () => {
    expect(resolveOutputPath("applications/2026-01-acme-dev/resume.pdf", root)).toBe(
      path.join(root, "applications", "2026-01-acme-dev", "resume.pdf"),
    );
  });
  it("absolute path inside the allowed folders", () => {
    const p = path.join(root, "bases", "a.pdf");
    expect(resolveOutputPath(p, root)).toBe(p);
  });
  it("is case-insensitive about the folder name", () => {
    expect(resolveOutputPath("BASES\\a.pdf", root)).toBe(path.join(root, "BASES", "a.pdf"));
  });
  it("normalizes dot segments that stay inside", () => {
    expect(resolveOutputPath("bases\\x\\..\\a.pdf", root)).toBe(path.join(root, "bases", "a.pdf"));
  });
  it("a not-yet-existing nested path", () => {
    expect(() => resolveOutputPath("bases\\new\\deep\\a.pdf", root)).not.toThrow();
  });
});

describe("resolveOutputPath rejects", () => {
  it.each([
    ["OLS file", "OLS\\x.pdf"],
    ["ols lowercase", "ols\\x.pdf"],
    ["OLS absolute", "__ROOT__\\OLS\\x.pdf"],
    ["OLS via traversal", "bases\\..\\OLS\\x.pdf"],
    ["other root folder", "profile\\x.pdf"],
    ["root file", "x.pdf"],
    ["traversal escaping", "..\\x.pdf"],
    ["traversal deep escape", "bases\\..\\..\\x.pdf"],
    ["other drive", "D:\\bases\\x.pdf"],
    ["other drive forward slash", "Z:/applications/x.pdf"],
    ["drive-relative", "C:x.pdf"],
    ["sibling prefix bases-evil", "bases-evil\\x.pdf"],
    ["sibling prefix basesX", "basesX"],
    ["sibling prefix applicationsX", "applications2\\x.pdf"],
    ["root itself", "."],
    ["empty", ""],
    ["bases folder itself", "bases"],
    ["bases folder itself with slash", "bases\\"],
    ["applications folder itself", "applications"],
    ["UNC", "\\\\server\\share\\bases\\x.pdf"],
    ["UNC forward slashes", "//server/share/bases/x.pdf"],
    ["extended prefix", "\\\\?\\C:\\bases\\x.pdf"],
    ["device prefix", "\\\\.\\C:\\bases\\x.pdf"],
    ["alternate data stream", "bases\\x.pdf:stream"],
    ["alternate data stream on folder", "bases:evil\\x.pdf"],
    ["trailing dot", "bases\\x.pdf."],
    ["trailing space", "bases\\x.pdf "],
    ["trailing dot folder", "OLS.\\x.pdf"],
    ["trailing space folder", "bases \\x.pdf"],
    ["8.3 short name", "OLS~1\\x.pdf"],
    ["8.3 short name in subfolder", "bases\\APPLIC~1\\x.pdf"],
    ["NUL byte", "bases\\x\0.pdf"],
    ["device name NUL", "bases\\nul"],
    ["device name with extension", "bases\\CON.pdf"],
    ["device name lowercase", "bases\\aux.txt"],
    ["device name COM1", "bases\\COM1"],
    ["device name LPT1 in subfolder", "applications\\lpt1\\x.pdf"],
    ["device name superscript digit", "bases\\COM¹.pdf"],
  ])("%s", (_name, input) => {
    bad(input.replace("__ROOT__", root));
  });
});

describe("symlink / junction safety", () => {
  it("rejects a path through a link that points outside", (ctx) => {
    const link = path.join(root, "bases", "escape");
    try {
      // junction needs no elevation on Windows; symlink fallback for other platforms
      symlinkSync(outside, link, "junction");
    } catch (e) {
      ctx.skip(`could not create junction/symlink: ${(e as Error).message}`);
      return;
    }
    bad("bases\\escape\\x.pdf");
    bad("bases\\escape");
  });
});
