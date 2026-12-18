# StudyDesk: Artifact Edition

> **Layout note (Dec 2026):** the app code this README describes now lives in
> `../app/src` and is shared with the desktop app. Paths like `src/tutor/...` below mean
> `app/src/tutor/...`. This folder keeps the web edition's build settings and `check/`.

A version of StudyDesk that runs as a **Claude artifact**: a page hosted in your own
Claude account. The tutor calls Claude through `claude.use("sample")` on your normal
Claude plan. There is **no API key, no `.env`, no backend and no billing**. The spec is
[`SPEC.md`](SPEC.md) (a copy of `ARTIFACT-EDITION-SPEC.md`, v0.3-artifact).

Everything for this edition lives in this folder. The FastAPI + React app in
`backend/` and `frontend/` is unchanged and keeps working on its own.

## Run it locally (dev mock)

```sh
npm ci             # once, at the repo root (npm workspaces)
cd artifact
npm run dev        # http://localhost:5174, uses the dev mock platform
```

Outside claude.ai there is no `window.claude`, so the app uses the **dev mock**
(`src/platform/devPlatform.ts`): IndexedDB for storage and files, scripted tutor
replies with fake latency and streaming, no network and no model. The **Dev mock**
button (bottom right) opens a panel that can switch capabilities off and make the
next call fail with any error code. Mock data lives in this browser's IndexedDB
(`studydesk-dev-store`, `studydesk-dev-files`).

What works so far (phase A1):

- **Library** (`#library`): create courses and see their PDF and page counts. "Open a
  file without saving" works even when saving or uploading isn't available; non-PDF
  files are converted in the browser first, as in a course.
- **Course** (`#course-<id>`): drop PDFs, PowerPoint (.pptx), Word (.docx), images
  or text/Markdown files, up to 300 pages each.
  - Anything that isn't a PDF is turned into one in the browser
    (`src/convert/`): page images plus a searchable text layer.
  - The stored PDF must fit 20 MB.
  - Old .ppt/.doc files are refused with how to fix them.
  - Each file is read in a Web Worker (outline, visual-heavy pages, kind),
    uploaded, then listed.
  - To try conversions with generated files under `npm run dev`, run this in the
    browser console: `const f = await import('/dev/officeFixtures.ts')`, then
    `await f.samplePptx()`, `f.sampleLecturePptx()`, `f.sampleDocx()` or
    `f.sampleMarkdown()`.
  You can also change the mode or exam date, and delete documents or the course
  (each delete asks first, in the page).
- **Reader** (`#doc-<id>-p<n>`): pdf.js with selectable text, an outline (bookmarks,
  else large-font headings), lazy thumbnails, in-memory search and zoom. It
  remembers the last page.
  - Keys: ←/→, j/k, PgUp/PgDn, Home/End, +/−/0, `/` or Ctrl+F to search.

Added in phase A2 (each Claude call starts from a click and has a Stop button):

- **Tutor pane** (right; the **Tutor** button toggles it). Drag the divider
  between the page and the tutor to resize it; double-click it to reset. The
  **Answers: Fast / Thorough** switch trades careful thinking for speed.
  - **Explain:** "Explain this page", "Explain selection", or explain one figure.
    The first explanation of a page also runs the vision pass, which is stored, so
    each page is looked at once. "Regenerate" asks again; "Go deeper" uses the
    most capable model.
  - **Ask:** a chat about the selected text, or about the page.
  - **Check:** see "Added in phase A3" below.
- **Answers:** Markdown with KaTeX math, highlighted code, tables and Mermaid
  diagrams. A `[p.N]` citation jumps the reader to that page.
- **Figures:** on visual-heavy pages, **Figures** outlines what the vision pass
  found. Clicking an outline explains that figure, using the whole page plus a crop.
- **Skills** (sidebar tab): build the skill map from the PDF (merged into the
  course map), rename or remove subskills, jump to their pages. Levels show as
  10-cell bars that move as you answer check questions.
- **Usage:** the header shows "Tutor uses your Claude plan · N calls this session".

Added in phase A3 (the engine is plain code in `src/tutor/engine.ts`; Claude only
writes questions and grades answers):

- **Check tab:** pick a subskill under "Practise", then **Ask me a question**.
  One question at a time, with the drill that fits the next level (define and
  restate for level 1 up to tricky drills for level 5, such as finding a subtle bug or an input
  that breaks the code).
  - **Hint** climbs a ladder: nudge, pointer, worked example. More than a nudge
    still gets graded but does not count toward promotion.
  - **Show answer** reveals the model answer: no credit, no penalty.
  - After a miss, the next question is a fresh one of the same kind.
    **Explain what I missed** opens an explanation in the Explain tab.
- **Levels:** two correct answers in a row at the next level promote (level 5
  also needs one tricky question in the streak). A second miss on the same kind
  of question drops a level and logs the misconception. The target is level 3,
  or 4 in exam and interview mode.
- **Review and interleaving:** a subskill at level 3 or above is due again after
  1, 3, 7 and 14 days (a miss starts over). A due review, or every fifth
  question, comes from another subskill.
- **Mistakes log:** open misconceptions show under the question for the chosen
  subskill; **Got it** closes one. Attempts and mistakes are stored per course.
- In the dev mock, the grade depends on your answer: include the word "wrong" or
  "partial" to get that verdict; anything else is graded correct.
- `src/tutor/engine.vectors.json` holds the rules as test vectors; `npm test`
  runs them.

Added in phase A4:

- **Review** (`#review`, or **Review (N)** in the top bar): today's due subskills
  across courses, what comes up this week, and open misconceptions. **Review
  now** opens the subskill's pages with its review question; **Revisit** asks a
  fresh question on a misconception, and a correct answer closes it.
- **Library and course pages:** each course card shows overall % and how many
  subskills are due. The course page lists the skill map with levels, review
  dates and a **Practise** button, and has a **Tutor language** setting.
- **Cram mode:** when the exam is 3 days away or less, the course page offers it.
  It puts the highest-yield subskills first and keeps explanations and questions
  short.
- **End session** (Check tab): the skill map, what changed, open misconceptions,
  what is due and a RESUME block, ready to copy.
- **Phone:** under 900 px the reader shows Contents, Page and Tutor as tabs.
- **Hebrew:** tutor answers lay out right to left paragraph by paragraph; code
  stays left to right.
- To try review in the dev mock without waiting a day, raise a subskill to level
  3 in the Check tab, then come back tomorrow, or change its `review.due` in the
  `studydesk-dev-store` IndexedDB (browser dev tools) to today's date.

Added in phase A5 (the rest of the spec's feature list):

- **Highlights and notes:** select text on a page for a small bar: highlight in
  four colours, add a note, or explain it. The **Notes** tab lists them in page
  order, searches them, and copies them all as Markdown.
- **Explain an area:** **Area** in the reader, then drag a box over anything on
  the page (a diagram, part of a table, a formula) and choose **Explain this
  area**.
- **Scanned pages and photos:** a page with no text layer offers **Read this
  page**. Claude reads it once, and from then on search, explanations and check
  questions use that text (Hebrew and English).
- **Final assessment** (course page): 6-10 questions over every subskill, one at
  a time, no hints, graded together, with a score, per-subskill results, the top
  3 gaps and a copyable report. Levels change through the engine.
- **Study aids** (course page): flashcards with a flip view, a one-page cheat
  sheet, and practice problems with a hidden answer key. Copy them as Markdown or
  as a CSV for Anki, or **Save as PDF in this course**.
- In the dev mock, an uploaded image counts as a scan, and the assessment grades
  answers by keyword like the Check tab ("wrong", "partial").

Added in phase A6:

- **Check tab commands:** Easier / Harder (a fresh question a level down or up),
  Draw it (a diagram of the question, not the answer), Skill map, and keys
  (h hint, s skip, d draw, [ easier, ] harder, m map, n next, Ctrl+Enter submit).
- **Explain:** Explain differently and Another example (keys a and e; p page,
  g deeper, r regenerate).
- **Visual questions:** every third question is about a figure on the skill's
  pages, shown above the question, once Figures or Explain has looked at that
  page.
- **Photo answers:** "Add a photo of your work" sends a photo of a hand-drawn
  answer (a Gantt chart, a tree, a trace) to be graded with your text.
- **Continue from a Claude chat** (course page): paste a RESUME block to bring
  its levels, review dates and misconceptions into the course.

Added in phase A8:

- **Search this course** (course page): **Search words** looks through every
  document at once; **Search by meaning** takes a question, finds the pages that
  share its words, and has Claude rank them by what they mean, with a reason for
  each (one call).

Added in phase A7:

- **Steps tab:** step through the algorithm on a page, a selected piece of code
  or a figure (Steps next to it in the Explain tab's figure list), one action at
  a time: the current code line, the state with what changed, the figure part
  outlined, and a prediction to make before some steps. One call writes the
  steps; stepping is free.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | App with the dev mock |
| `npm test` (repo root) | Vitest |
| `npm run lint` / `npm run typecheck` (repo root) | oxlint / `tsc -b` |
| `npm run build` | App → `dist/` (publish this folder) |
| `npm run build:check` | Platform check page → `dist-check/` |

Builds fail if any file is over 16 MiB or the folder is over 30 MiB (the publish
budget). The pdf.js worker is emitted as a `.js` file next to the page.

## Layout

```
artifact/
  SPEC.md                 the Artifact Edition spec
  PLATFORM-NOTES.md       what the platform check found, and the decisions taken
  capabilities.json       what the published page declares (documentation only)
  check/                  platform check page (A-04)
  src/
    platform/             the ONLY code that touches window.claude
      types.ts            Platform interface: ask, askJson, limits, store, files, userId
      claudePlatform.ts   window.claude → Platform (sample, db, assets, user)
      devPlatform.ts      local mock (A-03); fixtures in dev/fixtures/
      errors.ts           error codes → UI action and one line of copy
    tutor/skill.ts        the tutor prompt, read at build time from
                          ../prompts/socratic_tutor.md (one source of truth)
    pdf/tinyPdf.ts        generates test PDFs in code (no PDFs in git)
```

## Publishing

Claude Code builds and tests; it does not publish. Publishing is done from a Claude
chat (SPEC.md section 11): build, publish the `dist/` (or `dist-check/`) folder as a
multi-file artifact, then declare the capabilities in `capabilities.json`. Keep the
artifact private.

## Rules that keep this safe

- No model SDK, no `api.anthropic.com`, no keys. The only path to Claude is `claude.use("sample")`.
- Never commit PDFs or anything from `data/` (the repo is public). Tests generate PDFs in code.
- Model output and stored text are never rendered as raw HTML.
