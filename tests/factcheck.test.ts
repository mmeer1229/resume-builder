import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractClaims, factCheck, factTokens } from "../src/factcheck.js";
import { loadBannedTerms } from "../src/redact.js";
import { buildHtml } from "../src/render.js";
import { TRACKS, type Profile, type Track } from "../src/schema.js";
import { selectBullets } from "../src/select.js";
import { renderSummary, yearsOfExperience } from "../src/summary.js";
import { headlineFor } from "../src/tracks.js";
import { loadProfile } from "../src/validate.js";

const profile = loadProfile("tests/fixtures/profile.fixture.yml");
const ASOF = new Date("2026-06-15"); // 8 years after the 2018-03 start
const YEARS = yearsOfExperience("2018-03", ASOF);

function html(track: Track = "it-mgr", p: Profile = profile, summary = renderSummary(p.summaries[track], YEARS)) {
  return buildHtml({ profile: p, track, selected: selectBullets(p, track, 6), summary, photoDataUri: null });
}
const check = (h: string, track: Track = "it-mgr", sourceIds?: Record<string, string | string[]>, p: Profile = profile) =>
  factCheck({ html: h, profile: p, track, sourceIds, asOf: ASOF });
// First </ul> closes the first role's bullet list.
const inject = (h: string, li: string) => h.replace("</ul>", `<li>${li}</li></ul>`);

describe("factCheck", () => {
  it("passes clean base HTML for every track", () => {
    for (const track of TRACKS) expect(check(html(track), track), track).toEqual({ ok: true, problems: [] });
  });

  it("accepts a plan headline made of supported words and blocks one that adds a claim", () => {
    const withHeadline = (headline: string) =>
      factCheck({
        html: buildHtml({ profile, track: "dev-mgr", selected: selectBullets(profile, "dev-mgr", 6), summary: renderSummary(profile.summaries["dev-mgr"], YEARS), photoDataUri: null, headline }),
        profile, track: "dev-mgr", asOf: ASOF, headline,
      });
    expect(withHeadline("Software Developer")).toEqual({ ok: true, problems: [] });
    const r = withHeadline("Principal Software Architect");
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toContain("principal, architect");
  });

  it("fails an injected bullet with an invented claim", () => {
    const r = check(inject(html("dev-mgr"), "Won the Fortune 500 Innovator award."), "dev-mgr");
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toContain("unsupported bullet, no sourceIds entry");
  });

  it("fails a bullet whose number changed, even with a declared source", () => {
    const h = html("dev-mgr").replace("by 40%", "by 60%");
    expect(check(h, "dev-mgr").ok).toBe(false);
    const ids = { "Built an inventory sync service that cut manual stock counts by 60%.": "acme-inventory-sync" };
    const r = check(h, "dev-mgr", ids);
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toContain("60%");
  });

  it("fails a spelled-out number change", () => {
    const h = html().replace("three plants", "four plants");
    const ids = { "Led an ERP rollout for a manufacturing client across four plants.": "globex-erp-rollout" };
    expect(check(h, "it-mgr", ids).problems.join("\n")).toContain("4");
  });

  const reworded = "Built a service to sync inventory, cutting manual stock counts by 40%.";
  it("fails a reworded bullet that adds a tool not in the source", () => {
    const text = "Built a Kubernetes service to sync inventory, cutting manual stock counts by 40%.";
    const r = check(inject(html("dev-mgr"), text), "dev-mgr", { [text]: "acme-inventory-sync" });
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toContain("kubernetes");
  });

  it("passes a reworded bullet with a valid sourceIds entry and supported tokens", () => {
    expect(check(inject(html("dev-mgr"), reworded), "dev-mgr", { [reworded]: "acme-inventory-sync" })).toEqual({ ok: true, problems: [] });
    expect(check(inject(html("dev-mgr"), reworded), "dev-mgr", { [` ${reworded.toUpperCase()}`]: ["acme-inventory-sync"] }).ok).toBe(true);
  });

  it("fails the same reworded bullet without sourceIds", () => {
    const r = check(inject(html("dev-mgr"), reworded), "dev-mgr");
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toContain("no sourceIds entry");
  });

  it("rejects a source id from another role or an unknown id", () => {
    const h = inject(html("dev-mgr"), reworded);
    expect(check(h, "dev-mgr", { [reworded]: "globex-team-lead" }).ok).toBe(false);
    expect(check(h, "dev-mgr", { [reworded]: "nope" }).ok).toBe(false);
  });

  it("never lets internal-only or unredacted text render", () => {
    const internal = "Prepared an internal audit of access controls for the compliance team.";
    expect(check(inject(html(), internal)).problems.join("\n")).toContain("must never render");
    // not even with the internal bullet declared as its own source
    expect(check(inject(html(), internal), "it-mgr", { [internal]: "globex-internal-audit" }).ok).toBe(false);
    const client = html().replace("an ERP rollout for a manufacturing client", "the ERP rollout for Initech");
    expect(check(client).problems.join("\n")).toContain("must never render");
  });

  it("requires the role note line to match", () => {
    expect(check(html().replace("Current role", "Director")).ok).toBe(false);
  });

  it("fails a wrong title, company or date", () => {
    expect(check(html().replace("Manager, Digital Solutions", "Director, Digital Solutions")).problems.join("\n")).toContain("title");
    expect(check(html().replace("Globex Corp", "Initrode Corp")).problems.join("\n")).toContain("Initrode");
    expect(check(html().replace("July 2022", "March 2021")).problems.join("\n")).toContain("dates");
  });

  describe("title lines", () => {
    const old = '<span class="t">Software Developer</span>';
    it("passes a role with titles and a note (the note is not rendered)", () => {
      const p: Profile = { ...profile, roles: profile.roles.map((r) => (r.id === "acme" ? { ...r, note: "Promoted twice" } : r)) };
      expect(check(html("dev-mgr", p), "dev-mgr", undefined, p)).toEqual({ ok: true, problems: [] });
    });
    it("fails a changed title", () => {
      const r = check(html("dev-mgr").replace(old, '<span class="t">Staff Software Developer</span>'), "dev-mgr");
      expect(r.problems.join("\n")).toContain("title");
    });
    it("fails a changed date", () => {
      const r = check(html("dev-mgr").replace("September 2020 - June 2022", "September 2019 - June 2022"), "dev-mgr");
      expect(r.problems.join("\n")).toContain("dates");
      expect(check(html("dev-mgr").replace("March 2018 - September 2020", "March 2018 - Present"), "dev-mgr").ok).toBe(false);
    });
    it("fails an invented title line and a dropped one", () => {
      const line = '<p class="title"><span class="t">Principal Engineer</span> | <span class="dates">June 2022 - Present</span></p>';
      const added = html("dev-mgr").replace('<ul class="bullets">', `${line}\n<ul class="bullets">`);
      expect(check(added, "dev-mgr").problems.join("\n")).toContain("title");
      const dropped = html("dev-mgr").replace(/<p class="title"><span class="t">Software Developer<\/span>.*?<\/p>\s*/, "");
      expect(check(dropped, "dev-mgr").ok).toBe(false);
    });
  });

  it("checks contact, headline and education", () => {
    expect(check(html().replace("pat@example.com", "pat@evil.com")).ok).toBe(false);
    expect(check(html().replace("BS Computer Science", "MS Computer Science")).ok).toBe(false);
    expect(check(html().replace("Dean&#39;s List", "Summa Cum Laude")).ok).toBe(false);
    expect(check(html(), "dev-mgr").ok).toBe(false); // IT Manager headline on a dev-mgr check
  });

  it("checks the summary years, and other summaries by their fact tokens", () => {
    const wrong = html("it-mgr", profile, renderSummary(profile.summaries["it-mgr"], YEARS + 4));
    expect(check(wrong).problems.join("\n")).toContain("summary");
    const free = "Software developer and manager with 8 years of experience shipping internal tools in TypeScript.";
    expect(check(html("dev-mgr", profile, free), "dev-mgr").ok).toBe(true);
    const tool = free.replace("TypeScript", "Kubernetes");
    expect(check(html("dev-mgr", profile, tool), "dev-mgr").ok).toBe(false);
    expect(check(html("dev-mgr", profile, free.replace("8 years", "9 years")), "dev-mgr").ok).toBe(false);
  });

  it("fails a years claim even when that number appears elsewhere in the profile", () => {
    // 40 is in the fixture ("by 40%"), so the generic number check alone would let it through.
    const free = "Software developer and manager with 8 years of experience shipping internal tools in TypeScript.";
    const r = check(html("dev-mgr", profile, free.replace("8 years", "40 years")), "dev-mgr");
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toContain("years of experience");
    expect(check(html("dev-mgr", profile, free.replace("8 years", "8+ years")), "dev-mgr").ok).toBe(true);
  });

  it("fails a skill or skill group that is not in the profile", () => {
    expect(check(html("dev-mgr").replace("TypeScript, Python, SQL", "TypeScript, Python, SQL, Rust"), "dev-mgr").problems.join("\n")).toContain("Rust");
    expect(check(html("dev-mgr").replace("Languages:", "Certifications:"), "dev-mgr").ok).toBe(false);
    // a real skill in the wrong group is still unsupported
    expect(check(html("dev-mgr").replace("SQL", "Budgeting"), "dev-mgr").ok).toBe(false);
  });

  it("flags a stray number anywhere on the page", () => {
    const h = html().replace("<hr class=\"short\">", "<p>Ranked #1 of 500</p><hr class=\"short\">");
    const r = check(h);
    expect(r.problems.join("\n")).toContain('"500"');
  });

  it("matches profile text with HTML-escaped characters", () => {
    const text = "Cut R&D costs at Tom's shop & saved <5% of the \"annual\" budget.";
    const p: Profile = { ...profile, bullets: profile.bullets.map((b) => (b.id === "acme-ci-pipeline" ? { ...b, text } : b)) };
    const h = html("dev-mgr", p);
    expect(h).toContain("R&amp;D");
    expect(check(h, "dev-mgr", undefined, p)).toEqual({ ok: true, problems: [] });
    expect(extractClaims(h).education[0]?.honors).toBe("Dean's List");
  });

  // The real profile is personal and is not in the public copy of this repo.
  it.skipIf(!existsSync("profile/profile.yml"))("passes every track built from the real profile", () => {
    const real = loadProfile("profile/profile.yml");
    const banned = loadBannedTerms("profile/banned-terms.txt");
    for (const track of TRACKS) {
      const now = new Date();
      const summary = renderSummary(real.summaries[track], yearsOfExperience(real.roles.map((r) => r.start).sort()[0] ?? "", now));
      const h = buildHtml({ profile: real, track, selected: selectBullets(real, track, 6, banned), summary, photoDataUri: null, bannedTerms: banned });
      expect(factCheck({ html: h, profile: real, track }), track).toEqual({ ok: true, problems: [] });
      expect(extractClaims(h).headline).toBe(headlineFor(track));
    }
  });
});

describe("factTokens", () => {
  const t = (s: string, keep = false) => [...factTokens(s, keep)].sort();

  it("keeps numbers, tools, acronyms and hyphenated terms; frees plain words and sentence openers", () => {
    expect(t("Built a service on Azure with PostgreSQL, SSIS and Mina.AI for 5+ users at $7.5K, 40%, V9.")).toEqual(
      expect.arrayContaining(["azure", "postgresql", "ssis", "mina.ai", "5+", "$7.5k", "40%", "v9", "9"]),
    );
    expect(t("Managed a team of four engineers.")).toEqual(["4"]);
    expect(t("Azure migration led by me")).toEqual(["azure"]);
    expect(t("Set up an end-to-end pipeline")).toEqual(["end-to-end"]);
  });

  it("keeps openers on the source side and treats quoted terms as tokens", () => {
    expect(t("Azure first", true)).toContain("azure");
    expect(t('Used the "golden path" approach')).toContain("golden path");
  });
});
