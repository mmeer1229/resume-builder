---
description: Tailor a one-page resume to a job description (usage /tailor <path-to-jd.md> [--track dev-mgr|it-mgr|consulting])
argument-hint: <path-to-jd.md> [--track <track>]
---

Tailor a resume for the job in `$ARGUMENTS`. Follow the `tailor` agent rules in `.claude/agents/tailor.md` (Sonnet writes the plan, the code enforces it). Mo reviews the result; you never submit anything.

1. Read the JD file. Note the company, role, location, the posting URL if given, and the keywords (skills, tools, domain terms).
2. Pick the track from `--track`, or the closest of `dev-mgr`, `it-mgr`, `consulting`, and say why in `trackReason`.
3. Read `profile/profile.yml`. Choose bullets by id, best match first. Any non-internal-only bullet may be used, not just ones tagged for the track. Aim for about 9 to 12 bullets in total; the fitter trims the lowest-weight ones to reach one page and reports each cut. OLS gets most of them, Emprise 2 or 3. Read the whole file fresh for every job (Mo adds bullets often) and weigh every bullet, not the ones you remember. Keep each project's bullets together, with the bullet that names the project first, so no line depends on a neighbor from another project. The fitter trims from the end of each role's list, so put the projects that matter most for the JD first.
4. Reword a bullet only when it clearly helps a JD keyword, and only with wording the profile supports. Set `text` to the new wording and `sourceIds` to the bullet ids it draws on (same role). Never add a tool, number, title, client or claim the sources do not contain. If the JD wants something the profile lacks, put it in `gaps`. Do not fill it.
5. Write the plan to a scratch file (not under the output root):

```json
{
  "company": "Acme Analytics",
  "role": "Senior Software Engineer",
  "track": "dev-mgr",
  "trackReason": "why this track",
  "url": "https://...",
  "summary": "optional rewording, {{years}} stays a token",
  "bullets": [
    { "id": "ols-knowledge-engine-rag" },
    { "id": "ols-ai-agents", "text": "reworded text", "sourceIds": ["ols-ai-agents"] }
  ],
  "keywords": ["RAG", "TypeScript"],
  "gaps": ["Kubernetes"]
}
```

5b. Cover letter (when the posting asks for one, or Mo wants one): draft it with career-ops' method (`modes/cover.md` steps 2 to 6 in the sibling `career-ops` checkout: parse the JD, company research with a few searches, tone) and its writing rules in `modes/_writing.md`, but write only from `profile.yml` facts. Put 2 to 6 body paragraphs in `coverLetter.paragraphs` (no greeting or sign-off; they are generated). Never claim management years or tools the profile lacks: address a gap by stressing what the profile does support. List any JD term the letter names in `coverLetter.mentions`. Do not use career-ops' own letter PDF script; ours runs the fact, leak and ATS checks first.
6. Run `npm run tailor -- --jd <jd.md> --plan <plan.json>`. It writes `applications\<yyyy-mm>-<company>-<role>\` with `jd.md`, `MO_MEER_RESUME.pdf` and `tailoring-notes.md`, and refuses an existing folder unless `--force`. The fact check, ATS check and leak check run first and block the build on a failure. Fix the plan and rerun; do not weaken a check.
7. Read `tailoring-notes.md` and, if there is one, all of `MO_MEER_COVER_LETTER.md`. Check every word under "New words", the keywords that did not land, and the gaps. A reworded qualifier (led to owned, supported to led) is a change of claim even though no check catches it: undo it.
8. Tell Mo the folder path, the track and why, the matched keywords, the gaps, every reworded bullet with its new words, and what was cut. Send `MO_MEER_RESUME.pdf` and the notes file with SendUserFile when Mo is on a remote machine. Say plainly that this is a draft for Mo's review.
