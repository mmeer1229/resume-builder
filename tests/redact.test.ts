import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findLeaks, loadBannedTerms, renderableText } from "../src/redact.js";
import type { Bullet } from "../src/schema.js";

const base: Bullet = {
  id: "b",
  role: "r",
  text: "Real text for Initech.",
  tracks: ["dev-mgr"],
  weight: 3,
  disclosure: "public",
  source: "s",
};

describe("renderableText", () => {
  it("returns text for public", () => {
    expect(renderableText(base)).toBe("Real text for Initech.");
  });
  it("returns publicText for redact-client", () => {
    expect(renderableText({ ...base, disclosure: "redact-client", publicText: "Generic text." })).toBe("Generic text.");
  });
  it("returns null for internal-only", () => {
    expect(renderableText({ ...base, disclosure: "internal-only" })).toBeNull();
  });
});

describe("loadBannedTerms", () => {
  it("skips comments and blanks and trims", () => {
    const dir = mkdtempSync(join(tmpdir(), "banned-"));
    const file = join(dir, "banned.txt");
    writeFileSync(file, "# header\n\n  Jane Doe  \n   \n# another\nAcme Corp\r\nRob K\n");
    expect(loadBannedTerms(file)).toEqual(["Jane Doe", "Acme Corp", "Rob K"]);
  });
});

describe("findLeaks", () => {
  it("matches case-insensitively", () => {
    expect(findLeaks("worked with INITECH daily", ["Initech"])).toEqual(["Initech"]);
  });
  it("matches whole words only", () => {
    expect(findLeaks("ordered the Annual report", ["Ann"])).toEqual([]);
    expect(findLeaks("met Ann today", ["Ann"])).toEqual(["Ann"]);
    expect(findLeaks("Ann's team", ["Ann"])).toEqual(["Ann"]);
  });
  it("handles phrases and regex metacharacters safely", () => {
    expect(findLeaks("with Rob K on it", ["Rob K"])).toEqual(["Rob K"]);
    expect(findLeaks("with Rob Kates", ["Rob K"])).toEqual([]);
    expect(findLeaks("a C++ shop", ["C++"])).toEqual(["C++"]);
    expect(findLeaks("anything", ["(", ".*"])).toEqual([]);
  });
  it("returns each leaked term once, none when clean", () => {
    expect(findLeaks("Acme and acme and Bob", ["Acme", "Bob", "Zed"])).toEqual(["Acme", "Bob"]);
    expect(findLeaks("clean text", ["Acme"])).toEqual([]);
  });
});
