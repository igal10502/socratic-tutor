# Platform notes

What the platform check page (`check/`, A-04) found on claude.ai, and the decisions
taken from it. Runtime contract: 0.2.101.

**Run 1: 4 December 2026, 13:51**, check page `A0-1`, Claude desktop app (Electron
45 / Chrome 156, Windows). The page ran in an iframe on a `*.frame.claudeusercontent.com`
origin, under a path like `/_f/<id>/`. The viewer was the owner, with edit rights
(`isOwner`, `canEdit`, `can("data.write")` and `can("assets.write")` all true).

**Run 2: 13:57**, same page and viewer: the two Claude tests (`sample-text`,
`sample-image`).

**Status: all 10 tests pass.** Phase A0 is done.

## Results

| # | Question (SPEC.md item) | Test | Result |
|---|---|---|---|
| V1 | Do `sample`, `db`, `assets`, `user` all resolve non-null? | `use` | **Pass.** All four resolve. The user id is present (24 chars). |
| V2 | `sample.limits()` | `limits` | **Pass.** `maxPromptBytes` 262144. images: **`maxCount` 4**, `maxInputBytes` 20,000,000, JPEG/PNG/WebP/GIF. tools: `maxCount` 16. `modelTiers`: default, complex, quick, inherit. |
| V3 | Text sample: time to first text, streaming | `sample-text` | **Pass.** `"pong"` on the quick tier (`modelTierApplied: "quick"`, not truncated) in 3.46 s. That was the first Claude call of the view, so this time includes the permission prompt. `onText` fired **once**, with the whole answer, and its last `text` equalled the result. |
| V4 | Image sample with a generated PNG, via `sample.json` | `sample-image` | **Pass.** A 4.6 KB PNG; `sample.json` returned `{"number": 42, "colour": "blue"}` in 1.2 s on the quick tier. Image input and JSON parsing both work. |
| V5 | db write/read/query/update/delete under `data/users/<uid>` (4.2) | `db-flat` | **Pass.** Each call took about 230–430 ms. `where("_kind", "==", …)` finds the document. `update` merges, and a deleted document reads back as missing. Text like `hello <b>` comes back unchanged, as plain text. |
| V6 | Nested collections under a per-user document (4.2 [verify]) | `db-nested` | **Pass.** A child document can be written when its parent document doesn't exist, and listing the subcollection finds it. |
| V7 | `onSnapshot` delivers a confirmed write | `db-live` | **Pass.** Snapshots after a `set`: local pending at 3 ms, then server pending (`fromCache: false`) at 245 ms, then confirmed (`hasPendingWrites: false`, `fromCache: true`) at 487 ms. |
| V8 | `assets.upload` of a PDF, `fetch(url)` and `fetch("/_blob/" + id)`, pdf.js (4.3 [verify]) | `assets` | **Pass.** Upload took 472 ms, with a 32-char id, `url` = `/_blob/<id>` and type `application/pdf`. Both fetches returned 200 with identical bytes, and pdf.js opened them (2 pages, text, outline). Quota: **5,000 files, 1 GiB**. Delete took 707 ms and returned `deleted: true`, **but a fetch straight after still returned 200** (most likely a cached response). |
| V9 | pdf.js worker inside the artifact sandbox | `pdfjs-worker` | **Pass.** The module worker loads from the page's own `assets/…js`. pdf.js uses a real Worker. A page renders to a 1600 px JPEG in 232 ms. |
| V10 | localStorage / IndexedDB / clipboard / `#name` hashes (4.4) | `browser` | **Pass.** localStorage, IndexedDB, `crypto.randomUUID`, canvas JPEG and the clipboard API all exist. `location.hash = "#check-route-1"` reads back and fires `hashchange`. |

## Decisions

- **D-1 Store layout (V5, V6).** Keep one collection `data/users/<uid>`, with each
  key (`course_…`, `doc_…`, `page_…`, …) as a document. Each document gets a `_kind`
  field, which is stripped on read, so `list(kind)` is one `where` query. Nested
  collections work, but A1 doesn't need them.
  - Queries scan the whole collection, and an artifact's db holds at most 25,000
    documents. So before A3 adds `attempt_…` and `mistake_…` (which only grow),
    revisit this: group attempts into one document per skill or day, or move them
    into nested collections. Either way, the change stays behind `Store`.
- **D-2 Load timer (V7).** A cached snapshot arrives almost at once, and
  confirmation takes about 0.5 s. The 10 s timer stays as planned: one-shot `get`
  and `where().get()` calls go through `withTimeout`. Any live view added later
  clears its timer on the first snapshot with `fromCache: false`, or on an error.
  The UI treats `hasPendingWrites` as "saving…", not as an error.
- **D-3 PDF bytes (V8).** Load them with `fetch("/_blob/" + id)`. **No IndexedDB
  byte cache** and no re-select fallback: fetch worked. `Files.load` keeps its
  `file_unavailable` error for a pointer whose asset is gone.
- **D-4 Deleting a PDF (V8).** A deleted asset can still be served for a while, so
  the app must never treat a successful fetch as proof that a file exists. A
  document exists only if its `doc_…` row exists. Deleting a document removes its
  db rows first, then calls `assets.delete(id)`.
- **D-5 Upload limits (V8).** Keep 20 MB per PDF. The artifact as a whole holds
  1 GiB and 5,000 files (about 50 PDFs at the full 20 MB). A1 shows a clear error
  on `quota_or_state`. A storage meter from `assets.list().usage` is optional, for A4.
- **D-6 Images (V2).** At most **4 images per call**. The vision pass sends 1 (the
  page). A figure explanation sends at most 2 (page + crop). Read `maxCount` from
  `limits()` and never assume a larger number.
- **D-7 pdf.js (V9).** Use v6.5.438 with the worker emitted as `.js` and loaded
  through `PDFWorker`; this setup is proven. Rendering is fast enough to make page
  JPEGs on demand (SPEC.md 5).
- **D-8 Routing and storage (V10).** Hash routes (`#library`, `#course-<id>`,
  `#doc-<id>-p<n>`, `#review`) work. localStorage and IndexedDB work, and stay for
  per-browser conveniences only (zoom, pane widths), wrapped in try/catch. "Copy"
  uses `navigator.clipboard.writeText`, with select-the-text as the fallback.
- **D-9 Model tiers (V2).** `quick`, `default` and `complex` are all offered, as
  SPEC.md DA-2 assumes. `inherit` exists but isn't used.

- **D-10 Streaming (V3).** A short quick-tier answer arrives as one `onText` call,
  so the UI never counts on getting several chunks. Each update assigns `text` (as
  `Platform.ask` already does) and shows "Thinking…" until the first one arrives.
  Streaming on long default-tier explanations isn't measured yet. A2 checks it on
  a real explanation and keeps the Stop button either way.
- **D-11 Images and JSON (V4).** Send page images as `Blob`s in `images` and ask
  for JSON with `sample.json`. Grading (call e) can use the quick tier as planned:
  it read the image and answered with valid JSON in about 1 s. Every reply is still
  validated by hand (SPEC.md 7.1).

## A1 on claude.ai

**4 December 2026:** the published app (`dist/` from `f026bc3`) worked on claude.ai:
create a course, upload a real lecture PDF, open it, turn pages, reload. It reopened
on the same page. This was the last A1 "Done when" item.

## Decisions taken while building A1

- **D-12 Page rows are created lazily.** Upload doesn't write one `page_<docId>_<n>`
  row per page (SPEC.md 8): 300 pages would mean 300 sequential writes of about
  0.3 s each, and the db holds at most 25,000 documents. The visual-heavy flags go on
  the document row instead (`visualPages: number[]`). A2 creates a page row only when
  the vision pass stores a result for that page.
- **D-13 Ingest worker.** `src/ingest/ingest.worker.ts` imports the pdf.js worker
  bundle, so pdf.js runs entirely inside our one worker; it doesn't start a second,
  nested one. Importing that bundle also makes it register on the worker's port and
  post its own handshake. So every StudyDesk message carries a `tag`, and untagged
  messages are ignored. If the worker can't start, the same code runs on the main
  thread with pdf.js's normal worker.
- **D-14 pdf.js worker URL.** Import it with `?url` (`src/pdf/pdfjs.ts`). The
  `new URL('pdfjs-dist/…', import.meta.url)` form works in a build but not under the
  dev server, where pdf.js silently fell back to a main-thread "fake worker". The
  check page keeps the `new URL` form, which is proven on claude.ai.
- **D-15 react-pdf suspends.** `<Page>` suspends while it lazy-loads its own parts.
  Each use has its own `<Suspense>`; without one, the app-level boundary unmounted
  the reader and reloaded the PDF in a loop.
- **D-16 Search.** The text is re-extracted in the ingest worker (`text` mode) the
  first time the search tab opens, then kept in memory for the page load. Query
  rules match the backend's FTS5: every word must match and the last word may be a
  prefix. Hebrew final letters are folded (ך→כ, ם→מ, …) so prefixes match.

## Decisions taken while building A2

- **D-17 Vision results are stored per page.** `page_<docId>_<n>` holds the validated
  call (a) result and its `promptVersion`. A page with a stored result for the
  current version is never sent again. Bumping `PROMPT_VERSION.vision` makes every
  page eligible once more. The vision pass runs the first time a page is explained,
  or from "Find figures" / "Figures", never on its own.
- **D-18 Skill pages point at documents.** `Skill.pages` is `[{doc, n}]` instead of
  bare page numbers (SPEC.md 8 lists `pages[]`), because one course map spans
  several PDFs. Rebuilding the map from a PDF replaces only that PDF's pages.
  Levels, streaks and fails are never touched by call (b). The doc row records
  `skillMapVersion`.
- **D-19 Every error code has a fixed reaction** (`platform/errors.ts` → `actionFor`):
  - hide-tutor codes hide the pane for the view, with the reason in one line;
  - `images_unavailable` switches the tutor to text only for the view;
  - `rate_limited` and `session_expired` say so and keep the buttons;
  - `invalid_json`, `empty_completion`, `prompt_too_large` and `image_rejected`
    offer "Try again";
  - `refused` clears the partial answer;
  - `upstream_error` keeps the partial, marked "(interrupted)", with Retry;
  - `cancelled` returns to idle silently.

  All were exercised through the dev panel, which now arms the next real call.
- **D-20 Rendering model output.** marked → DOMPurify, KaTeX with
  `throwOnError` (shown as code on failure), and highlight.js for 13 languages.
  Mermaid is validated with `mermaid.parse` and drawn at `securityLevel: 'strict'`;
  its SVG is sanitized again, and a diagram that fails shows its source. Mermaid's
  source is read from the code text, because DOMPurify drops attributes that
  contain `-->`. Links: `[p.N]` citations are kept and other `https:` links open in
  a new tab; every other href is removed.
- **D-21 Page images use pdf.js display rendering,** which is scheduled with
  `requestAnimationFrame`. While the page is hidden (another browser tab), the
  render waits and resumes when the page is shown again. Stop works at any point,
  including mid-render.
- **D-22 Call count (A-01)** counts calls the app started this session, including
  ones that later failed or were stopped. It resets on reload.

## PowerPoint, Word, images and text (added before A3, at the user's request)

- **D-23 Everything becomes a PDF in the browser.** `src/convert/` turns .pptx,
  .docx, PNG/JPEG/WebP/GIF, .txt and .md into a PDF before ingest, so the reader,
  search, outline, vision and tutor stay PDF-only. Each slide or page is rendered
  offscreen:
  - .pptx with our own renderer, drawn straight to a canvas (D-27);
  - .docx with docx-preview (Word's own page breaks);
  - .txt and .md as A4 pages, with Markdown through the sanitizing renderer;
  - images become one page each.

  Word and text pages are captured with modern-screenshot as a JPEG (about 1800 px on
  its long side); slides are drawn at 1600 px. The PDF is built with pdf-lib: the page image plus an invisible text layer
  (rendering mode 3) in embedded Noto Sans and Noto Sans Hebrew subsets. pdf.js
  reads the text back for search, selection and the outline heuristic, including
  Hebrew in reading order (tested in node). The stored asset is the PDF; the doc row
  keeps the original filename and `source`.
- **D-24 Rendering waits (Word and text).** Pages wait for fonts, images and two
  animation frames before capture. Animation frames pause while the tab is hidden,
  so a hidden tab delays the conversion instead of capturing half-drawn pages. The
  upload box asks you to keep the tab open.
- **D-25 (superseded by D-27).** pptx-preview, the first PowerPoint converter,
  mis-drew real lecture decks: master logos over the content, rotated labels as
  stacked letters. It was also slow, about a second per slide through a DOM
  screenshot, and its source is closed. It and its chart library are removed.
- **D-26 Limits and refusals.**
  - Files to convert may be up to 60 MB; the resulting PDF must fit the 20 MB
    assets cap, and is refused with an explanation if it doesn't.
  - Old binary .ppt/.doc (OLE) files are refused with "save as .pptx/.docx or
    export a PDF". So are .odt/.odp/.xlsx/.rtf/.key.
  - Converted pages are flagged visual-heavy from the rendered content (images,
    SVG, charts and tables covering ≥ 20%, or < 300 characters), not from the
    all-image PDF.
  - Tall content is split at gaps between lines and padded to full-height pages,
    so short leftover pages don't fool the heading heuristic.
- Test files are generated in code (`dev/officeFixtures.ts`, with pptxgenjs and
  docx as devDependencies, never in the build); no Office file is committed.

## Faster, faithful PowerPoint; resizable tutor; faster answers (user feedback)

- **D-27 Our own PowerPoint renderer** (`src/convert/pptx/`). It reads the slide XML
  with JSZip and DOMParser and draws straight onto a canvas, with no DOM and no
  screenshot.
  - **Layering:** background, then master graphics, then layout graphics, then
    the slide's own shapes. `showMasterSp="0"` on a layout or slide hides the
    graphics underneath, which fixes the logo-over-content bug.
  - **Placeholders** take position, fill, line, body properties and text styles
    from their layout and master placeholders (by idx, then type).
  - **Text styles** inherit in order: presentation defaults, master text styles,
    the shape style's font color, placeholder lstStyles, then paragraph and run.
  - **Text layout:** wrapping, bullets (with Wingdings/Symbol look-alikes and
    autonumbers), spacing, alignment, right-to-left paragraphs, normAutofit
    fontScale / shrink, and vertical text (`vert`, `vert270`, stacked).
  - **Shapes:** about 50 preset geometries, custom geometry, line ends, gradients,
    rotation and flips, groups, cropped pictures (srcRect), tables (with the
    built-in default table style), charts (bar, column, line, area, pie and
    doughnut from cached values) and SmartArt (its drawing part).
  - **Not drawn:** EMF/WMF/TIFF pictures show as a dashed placeholder box, because
    browsers can't decode them.
  - **Speed:** in dev, a 2-slide deck converts, ingests and saves in 0.8 s.
  - **Search layer and visual flags** come from the slide's own shapes only, not
    from master or layout decoration.
- **D-28 Resizable tutor pane.** A divider between the page and the tutor works
  like Claude's side panel. Drag it, or focus it and use ←/→ (Shift for bigger
  steps, Home/End for the limits); double-click resets it.
  - The page view keeps at least 280 px.
  - The width is saved per browser.
  - The PDF page re-fits 120 ms after resizing stops, not on every pixel.
- **D-29 Faster explanations.**
  - The first explanation of a page no longer waits for the vision pass: both
    start together, and Stop cancels both.
  - A Fast / Thorough setting (saved per browser, Fast by default) sends
    `effort: "low"` with every call except "Go deeper", so Claude thinks less
    before it writes.
  - While the tutor thinks, it shows the seconds elapsed.

- **D-30 Custom geometry and SmartArt.**
  - Custom shapes (and PowerPoint's own shapes saved as custom geometry, as
    SmartArt does) are drawn through their guides. Every DrawingML formula is
    supported (`*/ +- +/ ?: abs at2 cat2 sat2 cos sin tan max min mod pin sqrt
    val`), as are the built-in names (w, h, ss, hc, vc, wd2…ssd32, cd2…7cd8).
    Unknown guide names used to count as 0, collapsing points into the corner:
    wedges and huge filled areas.
  - Paths marked `fill="none"` are only stroked, and `stroke="0"` only filled.
  - `arcTo` angles are converted to the ellipse's parametric angle.
  - SmartArt text uses its own text box (`dsp:txXfrm`), and each diagram is
    matched to its drawing through its data part, not by document order.
- **D-31 Reader lists.**
  - Search hits are listed in page order, not by score (user request).
  - Outline rows keep one layout: page number in a fixed column on the left, and
    the title starting at the same edge whatever its script (`unicode-bidi:
    plaintext`, so Hebrew still reads correctly).
  - Titles are clamped to two lines, levels are indented, and the current section
    has an accent bar and stays scrolled into view.

- **D-32 Groups never scale strokes or text** (found with the user's real deck,
  Lesson01, kept only in the git-ignored `data/` folder).
  - Group children often use small "child units" (e.g. a box 1008 wide in a
    group scaled about 1600×). Groups used to be drawn by scaling the canvas, so a
    1 px outline became a band about 1600 px wide (the black "lens" regions), 3 pt
    arrows became giant red wedges, and text became huge and fell off the slide
    (the "empty" boxes).
  - Groups now map each child's box into slide coordinates (`groupMap`) and leave
    line widths and font sizes alone, as PowerPoint does. Group rotation and flips
    still turn the children as a whole.
  - Path gradients (`<a:path path="shape|circle|rect">`, white center to edge
    color) are drawn as elliptical radial fills clipped to the shape.
  - On the real deck: 55 slides convert in 1.2 s in dev (about 1 minute with
    pptx-preview), giving a 6.5 MB PDF with 41 outline headings.
  - **4 December 2026:** the user re-added the deck in the published artifact
    (`bf982fe`) and confirmed it now renders correctly.

## Decisions taken while building A3

- **D-33 The engine is code, not a prompt.** Levels, streaks, demotion, review
  intervals, drill choice and interleaving live in `src/tutor/engine.ts` as pure
  functions. Claude writes the question (call d) and grades the answer (call e);
  it never decides a level. `engine.vectors.json` states the rules as test vectors.
- **D-34 Hints come with the question.** Call d returns the three hint rungs
  (nudge, pointer, worked example) with the question, so a hint costs no extra
  call. The grade call is told how many were used. A hint beyond the nudge means
  a correct answer does not count toward promotion.
- **D-35 Engine state lives on the skill row.** The streak, the misses per kind,
  the adversarial flag, the review interval and due date and the peak level are
  fields of the skill record, not separate review rows. Attempts and mistakes are
  their own records (`attempt_<course>_<time>`, `mistake_<course>_<time>`).
- **D-36 After a miss, the same kind again.** A partial or wrong answer (or a
  revealed one) makes the next question on that skill a fresh one of the same
  kind, so a second miss of that kind can demote.
- **D-37 A misconception is logged once.** If the same text is already open for
  that skill it is not added again.
- **D-38 Calls d and e use `cache: false`.** A repeated question or grade would
  defeat practice. Grading uses the quick tier; it is stricter in exam mode.
- **D-39 One text box for every drill.** Parsons drag-and-drop and diagram
  editing are deferred; those drills are answered in words or code.
- **D-40 The dev mock grades by keyword.** An answer containing "wrong" or
  "partial" gets that verdict; anything else is correct. Only the quoted answer
  is read, not the JSON template that follows it.
- **Checked in the dev mock (4 December 2026):** two correct answers promoted
  Process states 0 → 1; two wrong "state table" answers demoted it back to 0
  and logged a misconception; levels and misconceptions survived a reload; the
  hint ladder and Show answer behaved as above.
- **4 December 2026, claude.ai:** the user ran a check session in the published
  artifact (`f8839d9`) and confirmed it works.

## Decisions taken while building A4

- **D-41 Review hands off to the reader.** A review question needs the subskill's
  page text, and only an open PDF has it. "Review now" (Review screen or course
  page) opens the skill's first page with the Check tab on that subskill and asks
  its question. The hash can't carry this (SPEC.md 4.4), so a one-shot intent in
  memory does (`lib/intent.ts`). The click is the user's action for that call.
- **D-42 A due focus skill gets its review question first,** at its current level,
  before any question toward the next level. The default focus is a skill due
  today, then the first below the target.
- **D-43 Cram mode** (skill: "Cram mode"). Target level 4. Skills are ranked by
  (pages the skill covers + 2 × open misconceptions) × gap to level 4. The page
  count stands in for "likely exam weight". The top half (at least 3) is kept;
  the rest are marked "low yield" and left out of interleaving. Questions and
  explanations are asked to be short and exam-style. The course page suggests
  cram mode when the exam is 0–3 days away; the user switches.
- **D-44 Misconceptions are revisited before they close** (F-16). A question on a
  skill with open misconceptions revisits the oldest one; a correct answer
  closes it ("Misconception cleared"). "Got it" still closes one by hand.
- **D-45 The session-end summary is plain text** in the skill's skill-map format,
  with a RESUME block (F-26 format) to paste into a Claude chat. "Copy" tries the
  clipboard API, then the older copy command, then selects the text and asks for
  Ctrl+C, because the artifact frame may block the clipboard.
- **D-46 Phone layout.** Under 900 px the reader shows one pane at a time
  (Contents / Page / Tutor). Hidden panes stay mounted, so the tutor keeps its
  state and the page keeps its size. Choosing an outline item, search hit or
  citation shows the page. Zoom buttons and the Sidebar/Tutor toggles are hidden
  there; the usage note shortens to "N calls".
- **D-47 Right-to-left text** (F-23). Every block of a tutor answer gets
  `dir="auto"`, so a Hebrew paragraph under an English heading reads right to
  left. Code blocks are always left to right; inline code, math and page
  citations are isolated. The course page has a tutor language setting (Follow
  me / English / Hebrew).
- **Checked in the dev mock (4 December 2026):** a subskill due today showed on
  the library card and as "Review (1)". Review now opened its page with a review
  question; a correct answer moved it to "in 3 days". A correct answer on Process
  states closed its oldest misconception. The summary text was right. An exam 2
  days away suggested cram mode, which reordered the skill map. At 375 px the
  reader, Review, library and course pages worked, and Practise opened the Tutor
  tab with a question.
- **4 December 2026, claude.ai:** the user ran the published artifact (`b397cb0`)
  on desktop and on a phone and confirmed both work as intended.

## Checked on claude.ai after A4 (4 December 2026)

- **A2 "Done when":** on a real lecture with a diagram, a chart, a table, a
  formula and a code screenshot (kept out of git), the user confirmed every
  figure gets a full explanation in the published artifact.
- **Explain speed:** the user found answers start quickly in both Fast and
  Thorough modes.

## A5: the rest of the spec (user request, 4 December 2026)

- **D-48 Drag a box to explain (F-32).** "Area" in the reader turns the page into
  a drag surface; the box becomes an explain request with the page image and the
  crop (`page+crop`, like a figure). It needs image sending; without it the
  button is hidden.
- **D-49 Highlights and notes (F-15, F-14).** Selecting text on a page shows a
  small bar: four highlight colours, Note, and Explain. Highlights are stored as
  page fractions (`note_<docId>_<id>`), drawn over the page without blocking
  selection, and deleted with the document. The Notes tab lists them in page
  order, searches quote and note (the PDF search's normaliser, so Hebrew folds),
  edits notes (saved half a second after typing stops) and exports Markdown with
  a Copy button. Saved documents only.
- **D-50 Scanned pages are read by Claude, not Tesseract (F-22).** The artifact
  can't fetch OCR language data from a CDN, and bundling Hebrew + English data
  would add about 20 MB. A page with almost no text layer (under 20 characters)
  shows a notice and **Read this page**: the vision pass, which already returns
  `ocrText` for such pages, now asks for all the text in reading order and in
  its own languages. That text is stored with the page record, loaded again on
  later visits, added to search, and used as page text by explanations, check
  questions, the assessment and study aids. One call per page, from a click,
  never a whole-document pass (SPEC.md 4.1). Uploaded photos and images are
  scans too.
- **D-51 Final assessment (F-20)** at `#assess-<courseId>`.
  - The engine plans it: one question per subskill at its next level (more than
    10 subskills: the 10 lowest; fewer than 6: the lowest get a second), at
    least one level-5 adversarial question (the strongest skill) and one with a
    visual.
  - Two calls: one writes all the questions, shown one at a time with no hints;
    one grades every answer at the end and names the top 3 gaps (an exam
    estimate in exam mode).
  - Grades go through `applyGrade` in order, as non-review questions with no
    hints; a skipped answer scores 0 and leaves the level alone. Attempts,
    misconceptions (deduplicated) and the report are stored
    (`assessment_<courseId>_<id>`); earlier reports can be reopened.
  - Answers live in memory: leaving the page loses them (the page says so).
- **D-52 Study aids (F-21)** at `#aids-<courseId>`: flashcards (flip view,
  shuffle), a one-page cheat sheet (streamed; "5 things most likely to cost
  points" in exam and cram mode) and practice problems with the answers hidden.
  One call each, made from every subskill's pages and the open misconceptions,
  and the latest of each kind is stored (`aid_<courseId>_<kind>`).
- **D-53 Exports are Copy buttons; PDFs become course documents.** Downloads
  are blocked in an artifact (SPEC.md 4.4), so Markdown, the Anki CSV and the
  reports are copied, with the select-and-Ctrl+C fallback. "Save as PDF in this
  course" runs the aid's Markdown through the normal upload path (text → PDF), so
  it appears in the course's documents and opens in the reader. The Anki CSV uses
  Anki's plain-text import header and HTML fields, with math as `\(…\)`.
- **D-54 Course material for course-wide calls** (`tutor/material.ts`): up to 2
  pages per subskill, 1,500 characters each, from any document of the course
  (opened only for this, then closed), with text read from scans where needed.
- **Checked in the dev mock (4 December 2026):** two highlights and a note
  survived a reload, and note search found "FAVOURITE queue". A boxed area was
  explained with the page (1600×1236) and the crop (1552×484). An uploaded image
  showed the scan notice; after Read this page, search found its text, in Hebrew
  too, after a reload. A 6-question assessment scored 3.5 / 6, moved Process
  states 0 → 1 through the engine and left the skipped skill alone. Flashcards,
  the cheat sheet and practice problems were made, stayed after a reload, and
  the practice problems were saved as a 1-page PDF in the course. The study aids
  page worked at 375 px.

- **4 December 2026, claude.ai:** the user ran the published artifact
  (`4d8c660`): touch highlights on a phone, the Copy buttons, a real final
  assessment and study aids all work.

## A6: the remaining spec items (user request, 4 December 2026)

- **D-55 Commands (F-19).** The Check tab has Easier / Harder (a fresh question
  one level down or up on the same skill: it doesn't count toward promotion and
  says so), Draw it (one quick, cached call: a diagram or table of the
  question's setup, without the answer) and Skill map (the text map). Explain has
  Explain differently and Another example (uncached variants of the same
  request) next to Regenerate and Go deeper. Keys, active while focus is in the
  tutor pane and not in a text box: Check: h hint, s skip, d draw, [ easier,
  ] harder, m map, n next, Ctrl+Enter submit. Explain: p page, a differently,
  e example, g deeper, r regenerate. None clash with the reader's keys.
- **D-56 Visual check questions (F-35).** Every third question, if the vision
  pass already found a figure on the skill's pages in this document, the
  question is about that figure. The drill depends on the figure and the level:
  label it (1-2), read the chart (charts and tables, 1-3), predict then reveal
  (2-4), spot the problem (3-5; adversarial at level 5). The question call gets
  the page and the crop, and the user sees the crop above the question. A retry
  after a miss keeps the visual drill. No figure found means a normal question,
  and no extra call is made to look for one.
- **D-57 Photo answers (F-36).** "Add a photo of your work" (camera on phones)
  attaches one image, shrunk to 1600 px JPEG in the browser. The grade call then
  uses the default tier (better at handwriting), says the photo is part of the
  answer, and asks Claude to name any unreadable part. A photo alone can be
  submitted. The photo is not stored; the attempt notes that there was one.
- **D-58 RESUME import (F-26).** "Continue from a Claude chat" on the course
  page reads a pasted RESUME block (from a chat reply or the End session
  summary), shows what it will change, then imports it: levels set as given
  (new subskills are added without pages), review dates from the block, the
  misconceptions logged on the next-focus subskill, the course mode and exam
  date, and the two strongest imported subskills due for a quick review today,
  so a question or two confirms the levels (skill: "pasting a resume block").
  This is the one place levels are set from outside the engine: it restores a
  state the user brings, and the review checks it.
- **Checked in the dev mock (4 December 2026):** the third Process states
  question was a "predict then reveal" question on the figure from page 4, with
  the crop shown. Harder gave a level-4 question marked "harder", Easier went
  back to level 3, Draw it drew a Mermaid diagram, and m toggled the map. A
  3000×2000 photo was sent at 1600×1067, graded "I read your drawing", and
  promoted the skill 2 → 3. Explain differently and Another example (the e key)
  were labelled in the explanation title. A pasted RESUME block showed its
  preview and imported levels, a new subskill, a misconception, exam mode and
  the date.

- **4 December 2026, claude.ai:** the user ran the published artifact
  (`aa783bc`) and confirmed A6 works.

## A7: step-through tracers (user request, 4 December 2026)

- **D-59 Steps are data, written once (F-24, F-37).** One call (default tier,
  cached) turns a page, a selection or a figure into 2-40 steps: a label, the
  explanation, the state after the step (what changed is marked), the code line
  it runs, and for a figure the region of the figure it is about. The player in
  the new **Steps** tab runs on that data with no further calls: Back, Next,
  Start again.
- **D-60 Predict before advancing.** Before some steps (never the first) the
  user picks what happens next from 2-5 choices. The next step stays hidden
  until they pick or choose "Just show me"; the answer is checked in the app,
  with Claude's one-line reason, and the right predictions are counted. These
  are practice: they don't change levels.
- **D-61 Process figures (F-37).** "Steps" next to a diagram, chart, table, code
  or formula in the Explain tab's figure list traces that figure: the crop is
  shown and each step's part of it is outlined. Code shows line numbers with the
  current line marked; the code block stays left to right in Hebrew pages.
- **Checked in the dev mock (4 December 2026):** a page trace held step 2 behind
  a prediction, showed "Not quite: it's A" with the reason for a wrong pick, then
  marked line 3 and the changed rows. A figure trace from the figure list moved
  its outline from the left half to the right part of the figure and scored the
  prediction. Both worked at 375 px.

- **4 December 2026, claude.ai:** the user ran the published artifact
  (`f0531dc`) and confirmed the tracers work.

## A8: search by meaning (user request, 4 December 2026)

- **D-62 Course search without embeddings (F-25).** An artifact has no
  embeddings service, and a local embedding model would be a large download, so
  "Search this course" on the course page works in two steps:
  - **Search words** searches every document of the course at once (the same
    per-document index as the reader, built on the first search, with text
    read from scans). Free.
  - **Search by meaning** takes the content words of the query (stop words out,
    English and Hebrew; a crude stem: no plural "s", long words lose their
    ending), finds every page with any of them, keeps the 30 that share the
    most, and sends their text (700 characters each) in one quick, cached call
    that returns up to 8 pages, best first, each with a one-line reason. Ids it
    returns that weren't candidates are dropped.
  - A page with none of the query's words can't be found this way; the reply's
    note then suggests other words.
- **Checked in the dev mock (4 December 2026):** "quantum" found 14 pages in
  four documents (including the scanned notes) in under a second; a question
  returned three pages with reasons and highlighted snippets.

- **4 December 2026, claude.ai:** the user ran a search by meaning in the
  published artifact (`5f0d5d9`) and confirmed it works.

## Word conversion, checked against Word (user report, 5 December 2026)

A real Hebrew course handout (.docx, 15 tables, code spans, lists) converted
badly. Word's own PDF of it (exported with Word, not committed) was the reference.

- **D-63 Put back what docx-preview drops** (`convert/office.ts`, docx-preview 0.4.1):
  - `w:bidiVisual`: right-to-left tables came out mirrored. Those tables get
    `direction: rtl`; each paragraph keeps the direction it had.
  - Theme fonts: only `majorHAnsi`/`minorHAnsi` were defined, so text in
    `majorBidi` (Hebrew) fell back to the page's sans-serif and every line broke
    differently. All `--docx-{major,minor}{Ascii,HAnsi,EastAsia,Bidi}-font`
    are defined from the theme; a blank script font is taken by the document's
    language, as Word does.
  - `w:contextualSpacing`: no gap between paragraphs of the same style (list
    items, code lines).
  - `w:tblHeader`: header rows are repeated on each page a table runs onto.
  - Tables are matched to the XML by order; if the counts differ, nothing is changed.
- **D-64 Page capture** (`convert/capture.ts`): docx-preview breaks pages only
  where Word last did, so a section can be several pages tall.
  - Pages after the first get the section's top and bottom margins.
  - Cuts avoid splitting a table row or picture, or a table's header from its
    first row.
  - Trailing empty paragraphs never make a page.
  - modern-screenshot can't evaluate CSS counters (list numbers showed as "."),
    so the numbers are computed and written in as text.
  - Shading taller than its line painted over cell borders; cells clip vertically.
  - The text layer joins a word split across Word runs ("C" + "ost" was "C ost").
- **Checked (5 December 2026, dev):** 16 pages against Word's 15; 12 start
  where Word's do. The rest differ because Word splits a table row across pages
  and we don't, and because line breaks differ slightly.

## Still open

- Every F-xx in the v0.2 spec is built, except F-27 (Docker and CI), which was
  dropped for this edition (SPEC.md 5).
