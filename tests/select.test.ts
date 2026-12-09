import { describe, expect, it } from "vitest";
import { rankBullets, selectBullets } from "../src/select.js";
import { loadProfile } from "../src/validate.js";
import { renderSummary, yearsOfExperience } from "../src/summary.js";

const profile = loadProfile("tests/fixtures/profile.fixture.yml");
const ids = (r: ReturnType<typeof selectBullets>) => r.map((x) => x.bullets.map((b) => b.id));

describe("selectBullets", () => {
  it("filters by track and drops internal-only, ordered by weight desc", () => {
    const r = selectBullets(profile, "it-mgr", 10);
    expect(r.map((x) => x.role.id)).toEqual(["globex"]);
    expect(ids(r)).toEqual([["globex-erp-rollout", "globex-vendor-review", "globex-team-lead"]]);
  });

  it("omits roles with no eligible bullets and keeps role order", () => {
    expect(selectBullets(profile, "dev-mgr", 10).map((x) => x.role.id)).toEqual(["acme", "globex"]);
    expect(ids(selectBullets(profile, "dev-mgr", 10))).toEqual([
      ["acme-inventory-sync", "acme-ci-pipeline"],
      ["globex-team-lead"],
    ]);
  });

  it("applies a numeric cap per role", () => {
    expect(ids(selectBullets(profile, "dev-mgr", 1))).toEqual([["acme-inventory-sync"], ["globex-team-lead"]]);
  });

  it("applies a per-role budget record; missing roles get everything", () => {
    expect(ids(selectBullets(profile, "dev-mgr", { acme: 1 }))).toEqual([["acme-inventory-sync"], ["globex-team-lead"]]);
    expect(ids(selectBullets(profile, "it-mgr", { acme: 1 }))[0]).toHaveLength(3);
  });

  it("breaks weight and track-count ties in profile order", () => {
    const p = structuredClone(profile);
    for (const b of p.bullets) Object.assign(b, { weight: 3, tracks: ["dev-mgr"] });
    expect(ids(selectBullets(p, "dev-mgr", 10))[0]).toEqual(["acme-inventory-sync", "acme-ci-pipeline"]);
  });

  it("ranks fewer-track bullets first among equal weights, regardless of profile order", () => {
    const b = (id: string, tracks: string[], weight = 5) => ({ id, tracks, weight });
    const ranked = rankBullets([b("wide", ["dev-mgr", "it-mgr", "consulting"]), b("narrow", ["consulting"])]);
    expect(ranked.map((x) => x.id)).toEqual(["narrow", "wide"]);
  });

  it("keeps profile order for equal weight and equal track count", () => {
    const b = (id: string) => ({ id, tracks: ["consulting"], weight: 4 });
    expect(rankBullets([b("a"), b("b"), b("c")]).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });

  it("lets weight dominate specificity", () => {
    const ranked = rankBullets([
      { id: "narrow4", tracks: ["consulting"], weight: 4 },
      { id: "wide5", tracks: ["dev-mgr", "it-mgr", "consulting"], weight: 5 },
    ]);
    expect(ranked.map((x) => x.id)).toEqual(["wide5", "narrow4"]);
  });

  it("selects the more specific bullet first within a role", () => {
    const p = structuredClone(profile);
    for (const x of p.bullets) x.weight = 3;
    p.bullets.reverse();
    expect(ids(selectBullets(p, "it-mgr", 10))[0]).toEqual(["globex-vendor-review", "globex-erp-rollout", "globex-team-lead"]);
  });

  it("ranks by the per-track weight, so one bullet can lead in one track and trail in another", () => {
    const a = { id: "a", tracks: ["dev-mgr", "it-mgr"], weight: 5, trackWeights: { "it-mgr": 2 } };
    const b = { id: "b", tracks: ["dev-mgr", "it-mgr"], weight: 4 };
    expect(rankBullets([a, b], "it-mgr").map((x) => x.id)).toEqual(["b", "a"]);
    expect(rankBullets([a, b], "dev-mgr").map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("selectBullets uses the effective weight for the requested track", () => {
    const p = structuredClone(profile);
    p.bullets.find((b) => b.id === "globex-erp-rollout")!.trackWeights = { "it-mgr": 2 };
    expect(ids(selectBullets(p, "it-mgr", 10))).toEqual([["globex-vendor-review", "globex-team-lead", "globex-erp-rollout"]]);
    expect(ids(selectBullets(p, "consulting", 10))).toEqual([["acme-inventory-sync"], ["globex-erp-rollout", "globex-team-lead"]]);
    expect(ids(selectBullets(p, "it-mgr", 1))).toEqual([["globex-vendor-review"]]);
  });

  it("keeps the specificity tie-break after the effective weight", () => {
    const p = structuredClone(profile);
    p.bullets.find((b) => b.id === "globex-erp-rollout")!.trackWeights = { "it-mgr": 3 };
    // vendor-review (1 track), erp (2 tracks), team-lead (3 tracks), all effective 3
    expect(ids(selectBullets(p, "it-mgr", 10))).toEqual([["globex-vendor-review", "globex-erp-rollout", "globex-team-lead"]]);
  });

  it("swaps redact-client bullets for publicText", () => {
    const bullets = selectBullets(profile, "it-mgr", 10)[0]!.bullets;
    expect(bullets[0]).toEqual({
      id: "globex-erp-rollout",
      text: "Led an ERP rollout for a manufacturing client across three plants.",
    });
  });

  it("never returns internal-only text", () => {
    const all = JSON.stringify(selectBullets(profile, "it-mgr", 10));
    expect(all).not.toContain("access controls");
  });

  it("throws a Leak error when rendered text contains a banned term", () => {
    expect(() => selectBullets(profile, "dev-mgr", 10, ["Dean"])).not.toThrow();
    const p = structuredClone(profile);
    p.bullets[0]!.text = "Built a sync service with Pat Rivera.";
    expect(() => selectBullets(p, "dev-mgr", 10, ["Pat Rivera"])).toThrow(/^Leak:.*acme-inventory-sync.*Pat Rivera/);
  });

  it("does not flag the original client name hidden behind publicText", () => {
    expect(() => selectBullets(profile, "it-mgr", 10, ["Initech"])).not.toThrow();
  });

  it("flags a leak in publicText", () => {
    const p = structuredClone(profile);
    p.bullets[2]!.publicText = "Led an Initech rollout.";
    expect(() => selectBullets(p, "it-mgr", 10, ["Initech"])).toThrow(/^Leak:.*globex-erp-rollout.*Initech/);
  });

  it("ignores banned terms in bullets that are not selected", () => {
    const p = structuredClone(profile);
    p.bullets[1]!.text = "Worked with Zed.";
    expect(() => selectBullets(p, "it-mgr", 10, ["Zed"])).not.toThrow();
  });
});

describe("yearsOfExperience", () => {
  it("counts whole completed years", () => {
    expect(yearsOfExperience("2021-11", new Date(2026, 10, 10))).toBe(5);
    expect(yearsOfExperience("2021-11", new Date(2026, 9, 31))).toBe(4);
    expect(yearsOfExperience("2021-11", new Date(2021, 10, 30))).toBe(0);
  });
});

describe("renderSummary", () => {
  it("replaces every {{years}}", () => {
    expect(renderSummary("{{years}} years, really {{years}}.", 5)).toBe("5 years, really 5.");
  });
  it("throws on any other token", () => {
    expect(() => renderSummary("{{years}} at {{company}}", 5)).toThrow(/company/);
  });
  it("renders a fixture summary", () => {
    expect(renderSummary(profile.summaries["it-mgr"], 5)).toBe("IT manager with 5 years of experience running systems and vendors.");
  });
});
