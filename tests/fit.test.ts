import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pageCount } from "../src/atscheck.js";
import { eligibleGroups, fitSelection, fitToOnePage, type Group, type Item } from "../src/fit.js";
import { buildHtml, renderPdf } from "../src/render.js";
import { selectBullets } from "../src/select.js";
import { loadProfile } from "../src/validate.js";

const item = (id: string, weight: number): Item => ({ id, weight, text: `text ${id}` });
const group = (id: string, weights: number[]): Group<{ id: string }> => ({
  role: { id },
  bullets: weights.map((w, i) => item(`${id}${i}`, w)), // already sorted high to low
});
const total = (sel: Group<{ id: string }>[]) => sel.reduce((n, g) => n + g.bullets.length, 0);
// Fake renderer: fits once at most `limit` bullets remain.
const fitsAt = (limit: number) => async (sel: Group<{ id: string }>[]) => (total(sel) <= limit ? 1 : 2);
const caps = { ols: 10, emprise: 5 };
const mins = { ols: 2, emprise: 1 };

describe("fitSelection", () => {
  it("cuts the globally lowest weight first", async () => {
    const eligible = [group("ols", [5, 4, 3]), group("emprise", [5, 2, 1])];
    const r = await fitSelection({ eligible, pagesFor: fitsAt(5), caps, mins });
    expect(r.cuts.map((c) => c.id)).toEqual(["emprise2"]);
    expect(r.selected.map((g) => g.bullets.length)).toEqual([3, 2]);
  });

  it("stops at maxPages, so a two-page fit keeps more bullets", async () => {
    const eligible = [group("ols", [5, 4, 3]), group("emprise", [5, 2, 1])];
    const pagesFor = async (sel: Group<{ id: string }>[]) => (total(sel) <= 3 ? 1 : total(sel) <= 5 ? 2 : 3);
    expect((await fitSelection({ eligible, pagesFor, caps, mins, maxPages: 1 })).selected.map((g) => g.bullets.length)).toEqual([2, 1]);
    const two = await fitSelection({ eligible, pagesFor, caps, mins, maxPages: 2 });
    expect(total(two.selected)).toBe(5);
    expect(two.pages).toBe(2);
  });

  it("cuts Emprise before OLS on a weight tie", async () => {
    const eligible = [group("ols", [5, 3, 3]), group("emprise", [5, 3, 3])];
    const r = await fitSelection({ eligible, pagesFor: fitsAt(4), caps, mins });
    expect(r.cuts.map((c) => c.role)).toEqual(["emprise", "emprise"]);
  });

  it("never goes below the minimums and throws a clear error when it cannot fit", async () => {
    const eligible = [group("ols", [5, 4, 3, 2]), group("emprise", [5, 4, 3])];
    await expect(
      fitSelection({ eligible, pagesFor: fitsAt(1), caps, mins, label: "track dev-mgr", overflowFor: async () => 2.2 }),
    ).rejects.toThrow(/track dev-mgr.*ols 2, emprise 1.*about 3 lines/);

    const seen: number[] = [];
    await fitSelection({
      eligible,
      caps,
      mins,
      pagesFor: async (sel) => {
        seen.push(sel.find((g) => g.role.id === "ols")!.bullets.length, sel.find((g) => g.role.id === "emprise")!.bullets.length);
        return total(sel) <= 3 ? 1 : 2;
      },
    });
    expect(Math.min(...seen.filter((_, i) => i % 2 === 0))).toBeGreaterThanOrEqual(2);
    expect(Math.min(...seen.filter((_, i) => i % 2 === 1))).toBeGreaterThanOrEqual(1);
  });

  it("returns the cut list in cut order with role, weight and text", async () => {
    const eligible = [group("ols", [5, 4, 3, 2]), group("emprise", [5, 1])];
    const r = await fitSelection({ eligible, pagesFor: fitsAt(3), caps, mins: { ols: 1, emprise: 1 } });
    expect(r.cuts.map((c) => c.id)).toEqual(["emprise1", "ols3", "ols2"]);
    expect(r.cuts[0]).toEqual({ id: "emprise1", role: "emprise", weight: 1, text: "text emprise1" });
  });

  it("stops immediately when it already fits", async () => {
    let calls = 0;
    const r = await fitSelection({
      eligible: [group("ols", [5, 4]), group("emprise", [3])],
      caps,
      mins,
      pagesFor: async () => (calls++, 1),
    });
    expect(calls).toBe(1);
    expect(r.cuts).toEqual([]);
    expect(total(r.selected)).toBe(3);
  });

  it("applies the starting caps before measuring", async () => {
    const r = await fitSelection({ eligible: [group("emprise", [5, 4, 3, 2])], caps: { emprise: 2 }, mins, pagesFor: fitsAt(99) });
    expect(r.selected[0]!.bullets.map((b) => b.id)).toEqual(["emprise0", "emprise1"]);
  });

  it("trims the less specific of two equal-weight bullets first within a role", async () => {
    const profile = loadProfile("tests/fixtures/profile.fixture.yml");
    for (const b of profile.bullets) b.weight = 3;
    profile.bullets.reverse(); // wide globex-team-lead now precedes narrow globex-vendor-review
    const eligible = selectBullets(profile, "it-mgr", 10).map(({ role, bullets }) => ({
      role,
      bullets: bullets.map((b) => ({ ...b, weight: 3 })),
    }));
    const n = eligible[0]!.bullets.length;
    const r = await fitSelection({ eligible, pagesFor: fitsAt(n - 1), caps: { globex: 10 }, mins: { globex: 1 } });
    expect(r.cuts.map((c) => c.id)).toEqual(["globex-team-lead"]);
  });

  it("trims by the per-track weight: the same bullet is cut in one track and kept in another", async () => {
    const profile = loadProfile("tests/fixtures/profile.fixture.yml");
    profile.bullets.find((b) => b.id === "globex-erp-rollout")!.trackWeights = { "it-mgr": 1 };
    const trim = async (track: "it-mgr" | "consulting") => {
      const eligible = eligibleGroups(profile, track, { acme: 10, globex: 10 });
      const n = eligible.reduce((sum, g) => sum + g.bullets.length, 0);
      return fitSelection({ eligible, pagesFor: fitsAt(n - 1), caps: { acme: 10, globex: 10 }, mins: { acme: 1, globex: 1 } });
    };
    const it = await trim("it-mgr");
    expect(it.cuts).toEqual([expect.objectContaining({ id: "globex-erp-rollout", weight: 1 })]);
    const consulting = await trim("consulting");
    expect(consulting.cuts.map((c) => c.id)).toEqual(["globex-team-lead"]);
    expect(consulting.selected.find((g) => g.role.id === "globex")!.bullets.map((b) => b.id)).toContain("globex-erp-rollout");
  });

  it("is deterministic", async () => {
    const run = () => fitSelection({ eligible: [group("ols", [5, 3, 3, 1]), group("emprise", [4, 3, 1])], pagesFor: fitsAt(4), caps, mins });
    expect(await run()).toEqual(await run());
  });
});

describe("fitToOnePage (real renderer)", () => {
  let root: string;
  const prevRoot = process.env.OUTPUT_ROOT;
  beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "resume-fit-"));
    process.env.OUTPUT_ROOT = root;
  });
  afterAll(() => {
    if (prevRoot === undefined) delete process.env.OUTPUT_ROOT;
    else process.env.OUTPUT_ROOT = prevRoot;
    rmSync(root, { recursive: true, force: true });
  });

  it("trims an overflowing profile to exactly one page", async () => {
    const base = loadProfile("tests/fixtures/profile.fixture.yml");
    const long = "Delivered a long, detailed piece of synthetic work across several teams and quarters, with measurable results for stakeholders. ".repeat(3);
    const padded = {
      ...base,
      bullets: [
        ...base.bullets,
        ...["acme", "globex"].flatMap((role) =>
          Array.from({ length: 10 }, (_, i) => ({
            id: `pad-${role}-${i}`,
            role,
            text: `${long}(${i})`,
            tracks: ["dev-mgr" as const],
            weight: 1 + (i % 3),
            disclosure: "public" as const,
            source: "test",
          })),
        ),
      ],
    };
    const opts = { profile: padded, track: "dev-mgr" as const, summary: "A summary.", photoDataUri: null, caps: { acme: 10, globex: 10 }, mins: {} };

    const r = await fitToOnePage(opts);
    expect(r.cuts.length).toBeGreaterThan(0);
    expect(r.pages).toBe(1);

    const out = await renderPdf(buildHtml({ ...opts, selected: r.selected }), path.join("bases", "fit.pdf"));
    expect(pageCount(out)).toBe(1);
  }, 120_000);
});
