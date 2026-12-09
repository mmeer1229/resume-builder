# Resume Builder

A local tool that turns one source-of-truth profile into one-page resumes and cover letters, tailored to each job, where **every claim on the page traces back to a fact you approved**.

AI is good at tailoring a resume and bad at staying honest while doing it. This project splits the work: an AI agent (Claude Code) chooses and orders bullets for a job description, and plain TypeScript code checks the result. Nothing renders unless it passes a fact check, an ATS (applicant tracking system) check and a leak check.

## Why

- **Truthful by construction.** Bullets live in `profile/profile.yml`, each with a source note. A tailored resume can select, reorder and lightly reword bullets, but the fact check blocks any number, tool, title or capitalized term the profile does not contain.
- **Readable by machines.** Every PDF is run through Poppler's `pdftotext` to confirm the text extracts in the right order, with no glued words or lost sections, the way an ATS would read it.
- **No accidental disclosure.** A banned-terms list (client names, colleague names, internal project names) is checked against every rendered resume and letter. Bullets can carry a client-free `publicText`, or be `internal-only` and never render.
- **One page, automatically.** A fitter renders the page, measures it, and trims the lowest-weight bullets until it fits, then reports each cut.
- **Fast per job.** From job description to reviewed PDF in minutes, with notes listing what changed, which keywords matched, every new word in a reworded bullet, and the gaps the profile cannot honestly fill.

## How it works

```
profile/profile.yml ──┐
                      ├─► plan.json ──► render (HTML/CSS → PDF, Playwright)
job description ──────┘   (Claude Code       │
                           /tailor picks     ├─► fact check   (claims vs. profile)
                           and orders        ├─► ATS check    (pdftotext extraction)
                           bullets)          ├─► leak check   (banned terms)
                                             └─► one-page fit (trims lowest weight)
                                                       │
                     output/applications/<yyyy-mm>-<company>-<role>/
                       jd.md · resume PDF · tailoring-notes.md · cover letter (PDF + .md)
```

There are three base tracks, each with its own summary, headline and skill groups: `dev-mgr` (software developer and manager), `it-mgr` (IT manager) and `consulting` (software consultant). A plan can also set its own headline, as long as every word comes from a track headline or a real job title.

## Quick start

Requirements: Node 20+, [Poppler](https://poppler.freedesktop.org/) (`pdftotext`, `pdfinfo`) on your `PATH` or in `POPPLER_BIN`, and Chromium for Playwright. Developed on Windows 11; the template uses Gill Sans MT and falls back to a system sans-serif elsewhere.

```bash
npm install
npx playwright install chromium

# Start from the fictional sample profile
cp profile/profile.example.yml profile/profile.yml
cp profile/banned-terms.example.txt profile/banned-terms.txt

npm run validate                          # schema check of profile.yml
npm run build:base -- --track dev-mgr     # one base resume
npm run build:bases                       # all three tracks
npm test                                  # 200+ Vitest tests
```

PDFs go to `output/` (set `OUTPUT_ROOT` to change it). Writes are restricted by a path guard to `bases/` and `applications/` under that root. Your real `profile.yml` and `banned-terms.txt` are git-ignored.

## Tailoring to a job

Tailoring runs inside [Claude Code](https://claude.com/claude-code) with the `/tailor` command in `.claude/commands/tailor.md`:

```
/tailor path/to/job-description.md [--track dev-mgr|it-mgr|consulting]
```

The agent reads the job description and the whole profile, writes a plan (bullet ids in order, optional rewording with declared source bullets, keywords, gaps, and an optional cover letter), then runs:

```bash
npm run tailor -- --jd job.md --plan plan.json [--force]
```

The code enforces the plan. If a check fails, nothing is written; the agent fixes the plan instead of weakening the check. A human reviews `tailoring-notes.md` and the PDF before anything is sent, and applications are always submitted by hand.

Subagent instructions in `.claude/agents/` cover profile curation (every bullet names its project and reads on its own), tailoring and adversarial review.

## The profile

```yaml
bullets:
  - id: acme-inventory-sync
    role: acme
    text: "Built an inventory sync service that cut manual stock counts by 40%"
    tracks: [dev-mgr, consulting]
    weight: 5                    # 1-5; the fitter trims low weights first
    trackWeights: { consulting: 3 }
    disclosure: public           # public | redact-client | internal-only
    publicText: "..."            # required for redact-client: the client-free wording
    source: "where this fact came from"
```

Contact details, per-track summaries (with a `{{years}}` token computed from the first start date), roles with title history, skills and education sit alongside. See `profile/profile.example.yml` and `src/schema.ts`.

## Commands

| Command | What it does |
|---|---|
| `npm run validate` | Validate `profile/profile.yml` against the schema |
| `npm run build:base -- --track <track>` | Build one base resume |
| `npm run build:bases` | Build all three bases |
| `npm run tailor -- --jd <jd.md> --plan <plan.json>` | Build a tailored resume (and letter) for one job |
| `npm run factcheck -- <resume.html>` | Fact-check rendered HTML against the profile |
| `npm run atscheck -- <resume.pdf>` | Check PDF text extraction |
| `npm run export:careerops` | Export a `cv.md` for [career-ops](https://github.com/career-ops-hq/career-ops) job scoring |
| `npm test` | Run the test suite |

## Project layout

```
src/        schema, selection, one-page fitter, renderer, fact/ATS/leak checks, tailor CLI
templates/  resume and cover letter HTML/CSS
tests/      Vitest suite and a fictional fixture profile
profile/    example profile and banned terms (your real ones stay local)
.claude/    the /tailor command and subagent instructions
docs/       end-to-end workflow with career-ops
```

## Notes

- Output file names currently use the author's name (`src/folders.ts`, `docFile`). Change the prefix for your own use.
- This is the public copy of a private working repo. Personal profile data, source notes and history are not published.

Built by Mo Meer with Claude Code.
