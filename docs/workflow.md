# Workflow: from a posting to a reviewed PDF

1. **Refresh the CV** (after any profile edit): `npm run export:careerops`.
2. **Find or paste a job** in the career-ops folder: `node scan.mjs`, or give the agent a posting URL.
3. **Evaluate** in a Claude session opened in `..\career-ops` (`/career-ops` evaluate mode). It writes `reports/NNN-...md`, `jds/<company>-<role>.md` and a tracker row. Apply only if the score and reasons make sense.
4. **Tailor** in a session in this repo: `/tailor ..\career-ops\jds\<file>.md`. It writes `applications\<yyyy-mm>-<company>-<role>\` with `jd.md`, `MO_MEER_RESUME.pdf`, `tailoring-notes.md`, and `MO_MEER_COVER_LETTER.pdf` plus `MO_MEER_COVER_LETTER.md` when the plan includes a letter. The letter is drafted with career-ops' cover method (company research, tone) but checked and rendered by our code.
5. **Review** `tailoring-notes.md` (every new word in reworded bullets, gaps) and the PDF. Mo applies by hand; nothing is ever submitted automatically.
6. **Track**: update the status in career-ops (`node set-status.mjs`).
