import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { profileSchema } from "../src/schema.js";
import { loadProfile, validateData, validateFile } from "../src/validate.js";

const FIXTURE = "tests/fixtures/profile.fixture.yml";

// Fresh copy of the valid fixture, loosely typed so tests can break it.
function fixture(): any {
  return parse(readFileSync(FIXTURE, "utf8"));
}

function errorsAfter(mutate: (p: any) => void): string[] {
  const p = fixture();
  mutate(p);
  return validateData(p);
}

function expectRejected(mutate: (p: any) => void, ...mentions: string[]) {
  const errors = errorsAfter(mutate);
  expect(errors.length).toBeGreaterThan(0);
  for (const m of mentions) expect(errors.join("\n")).toContain(m);
}

describe("valid profile", () => {
  it("parses the fixture", () => {
    expect(profileSchema.safeParse(fixture()).success).toBe(true);
    const profile = loadProfile(FIXTURE);
    expect(profile.bullets).toHaveLength(6);
    expect(profile.roles).toHaveLength(2);
  });

  it("validateFile returns no errors for the fixture", () => {
    expect(validateFile(FIXTURE)).toEqual([]);
  });

  it("reports a missing file as an error string", () => {
    expect(validateFile("tests/fixtures/nope.yml").join("\n")).toContain("nope.yml");
  });
});

describe("bullet rejections name the bullet id", () => {
  const id = "acme-inventory-sync";
  const bullet = (p: any) => p.bullets.find((b: any) => b.id === id);

  it("missing tracks", () => expectRejected((p) => delete bullet(p).tracks, id));
  it("empty tracks", () => expectRejected((p) => (bullet(p).tracks = []), id));
  it("unknown track", () => expectRejected((p) => (bullet(p).tracks = ["marketing"]), id));
  it("weight 0", () => expectRejected((p) => (bullet(p).weight = 0), id));
  it("weight 6", () => expectRejected((p) => (bullet(p).weight = 6), id));
  it("weight 2.5", () => expectRejected((p) => (bullet(p).weight = 2.5), id));
  it("unknown disclosure", () => expectRejected((p) => (bullet(p).disclosure = "secret"), id));
  it("empty source", () => expectRejected((p) => (bullet(p).source = ""), id));
  it("whitespace text", () => expectRejected((p) => (bullet(p).text = "   "), id));
  it("non-kebab id", () => expectRejected((p) => (bullet(p).id = "Bad_Id"), "Bad_Id"));
  it("publicText on a public bullet", () =>
    expectRejected((p) => (bullet(p).publicText = "Generic text."), id));
  it("redact-client without publicText", () =>
    expectRejected((p) => delete p.bullets.find((b: any) => b.id === "globex-erp-rollout").publicText, "globex-erp-rollout"));
  it("redact-client with whitespace publicText", () =>
    expectRejected((p) => (p.bullets.find((b: any) => b.id === "globex-erp-rollout").publicText = " "), "globex-erp-rollout"));
  it("bullet referencing a missing role", () =>
    expectRejected((p) => (bullet(p).role = "nowhere"), id, "nowhere"));
  it("duplicate bullet id", () =>
    expectRejected((p) => (p.bullets[1].id = p.bullets[0].id), "acme-inventory-sync"));
});

describe("trackWeights", () => {
  const id = "acme-inventory-sync"; // tracks: dev-mgr, consulting
  const bullet = (p: any) => p.bullets.find((b: any) => b.id === id);

  it("accepts overrides for tracks the bullet has", () =>
    expect(errorsAfter((p) => (bullet(p).trackWeights = { "dev-mgr": 1, consulting: 5 }))).toEqual([]));
  it("rejects a valid track the bullet does not have", () =>
    expectRejected((p) => (bullet(p).trackWeights = { "it-mgr": 3 }), id, "it-mgr"));
  it("rejects an unknown track", () => expectRejected((p) => (bullet(p).trackWeights = { marketing: 3 }), id, "marketing"));
  it("rejects 0, 6 and 2.5", () => {
    for (const w of [0, 6, 2.5]) expectRejected((p) => (bullet(p).trackWeights = { "dev-mgr": w }), id);
  });
});

describe("role titles", () => {
  const titles = () => [
    { title: "Senior Software Developer", start: "2020-09", end: "2022-06" },
    { title: "Software Developer", start: "2018-03", end: "2020-09" },
  ];
  const acme = (p: any) => p.roles[0]; // title "Senior Software Developer", 2018-03 to 2022-06
  const bad = (mutate: (t: any[], r: any) => void, ...mentions: string[]) =>
    expectRejected((p) => {
      const t = titles();
      mutate(t, acme(p));
      acme(p).titles = t;
    }, "acme", ...mentions);

  it("accepts the fixture's titles", () => expect(acme(fixture()).titles).toHaveLength(2));
  it("accepts a role without titles", () => expect(errorsAfter((p) => delete acme(p).titles)).toEqual([]));
  it("rejects titles[0] that differs from role.title", () => bad((t) => (t[0].title = "Director"), "titles"));
  it("rejects titles[0] end that differs from the role end", () => bad((t) => (t[0].end = "2022-05"), "titles"));
  it("rejects a current title on an ended role", () => bad((t) => delete t[0].end, "titles"));
  it("rejects a last start that differs from role.start", () => bad((t) => (t[1].start = "2018-04"), "titles"));
  it("rejects an older end that differs from the newer start", () => bad((t) => (t[1].end = "2020-08"), "titles"));
  it("rejects an older entry with no end", () => bad((t) => delete t[1].end, "titles"));
  it("rejects dates running backward", () =>
    bad((t) => {
      t[0].start = "2022-07";
      t[1].end = "2022-07";
    }, "titles"));
  it("rejects Digital Advisor in any titles entry", () => bad((t) => (t[1].title = "Digital Advisor"), "Digital Advisor"));
  it("rejects a bad title date format", () => bad((t) => (t[0].start = "Sept 2020"), "titles"));
  it("rejects an empty titles list", () => expectRejected((p) => (acme(p).titles = []), "acme"));
});

describe("role rejections name the role id", () => {
  it("duplicate role id", () => expectRejected((p) => (p.roles[1].id = p.roles[0].id), "acme"));
  it("Digital Advisor title, any case", () =>
    expectRejected((p) => (p.roles[0].title = "digital ADVISOR"), "acme"));
  it("bad start date format", () => expectRejected((p) => (p.roles[0].start = "03/2018"), "acme"));
  it("bad end date format", () => expectRejected((p) => (p.roles[0].end = "2022-13"), "acme"));
  it("allows an omitted end (present)", () => expect(errorsAfter((p) => (delete p.roles[0].end, delete p.roles[0].titles))).toEqual([]));
});

describe("other sections", () => {
  it("missing summary track", () => expectRejected((p) => delete p.summaries.consulting, "consulting"));
  it("missing contact email", () => expectRejected((p) => delete p.contact.email, "email"));
  it("education bad date", () => expectRejected((p) => (p.education[0].end = "May 2018"), "education"));
  it("skills accept optional tracks and reject unknown ones", () => {
    expectRejected((p) => (p.skills[1].tracks = ["nope"]), "skills");
  });
});
