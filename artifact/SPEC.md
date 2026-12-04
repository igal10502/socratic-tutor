# StudyDesk: Artifact Edition (no API key)

**Spec v0.3-artifact · 4 December 2026**
Companion to `StudyDesk-Spec.pdf` (v0.2). Read both. Where they disagree, this file wins for the Artifact Edition only. Nothing in this file changes the existing local app.

---

## 0. In one paragraph

Build a second version of StudyDesk that runs as a **Claude artifact**, a web page hosted in the user's own Claude account. Inside an artifact the page can call Claude via `claude.use("sample")`, including sending page images, so the tutor runs on the user's normal Claude plan. **There is no API key, no `.env`, no backend server and no billing.** PDFs are rendered in the browser with pdf.js. Progress (levels, mistakes, review queue) is stored with the artifact's private per-user database. The existing FastAPI + React app stays exactly as it is, paused after Phase 1.

---

## 1. Where the project stands (read before coding)

Repo: `igal10502/socratic-tutor` (public), branch `main`.

| Commit | What was done |
|---|---|
| `4e9333f` Phase 0 | Monorepo scaffold: FastAPI backend (`/health`), SQLModel on SQLite, Vite + React + TS + Tailwind frontend, `make setup/dev/test/lint`, pytest + ruff, Vitest + oxlint. `backend/prompts/socratic_tutor.md` = verbatim copy of the socratic-tutor SKILL.md. |
| `eb7953a` Phase 1 | F-01 upload, F-02 ingest (text, outline, FTS5 search, thumbnails, visual-heavy flag), F-28 page PNG renders at 150 DPI, F-03 pdf.js reader (outline, thumbnails, search, zoom, keys, `?page=N`), F-13 last page per document. 22 pytest + 15 Vitest tests. |

Up next in the v0.2 plan was Phase 2 (F-04 to F-06, F-12, F-29 to F-32: skill tree, explanations, vision). That phase needs `ANTHROPIC_API_KEY`, which the user does not want to use. The Artifact Edition replaces Phases 2 to 5 with phases A0 to A4 below, which run in the browser. `backend/app/tutor/engine.py` and `backend/app/vision/` were never written, so nothing gets thrown away.

The original kickoff rules still apply to the new work, adapted:
- One phase at a time. Stop at the end of each phase, show how to run it, and check it against that phase's "Done when".
- Leveling and review logic lives in code (here `artifact/src/tutor/engine.ts`), is unit-tested, and is never decided by the model.
- The tutor's behaviour comes only from `backend/prompts/socratic_tutor.md`. Never hard-code tutor behaviour in other prompts.
- Visual content is core: always send the rendered page image, never only the text layer.
- Commit messages reference requirement IDs (F-xx, or A-xx for new ones defined here).

---

## 2. Do-not-break rules (hard requirements)

1. **Work on a new branch** `artifact-edition`, created from `main`. Never commit to `main`, never merge, never force-push, never rewrite history. The user merges when they're ready.
2. **Only create files under `artifact/`.** Do not edit, move, rename, reformat or delete anything outside it: `backend/`, `frontend/`, `scripts/`, `Makefile`, `README.md`, `.env.example`, `.gitignore`, `.gitattributes`, `ruff.toml`. If you think a file outside `artifact/` needs a change, stop and ask.
3. **Read-only reuse.** You may read files from `frontend/src` and copy code into `artifact/src` (say where it came from in a comment). Do not import across folders, except for one allowed import: the tutor prompt, read at build time with `import skill from '../../backend/prompts/socratic_tutor.md?raw'` so there is one source of truth.
4. **The existing app must keep working.** Before every commit, run `make test` and `make lint` from the repo root. They must pass with no changes to their files.
5. **No keys, no billing paths.** Never add `@anthropic-ai/sdk` or any other model SDK. Never call `api.anthropic.com` or any model API. Never add a `.env` file or read environment secrets. The only way the app reaches Claude is `claude.use("sample")`.
6. **Never commit lecture PDFs** or anything from `data/`. The repo is public, so committing course material could be a copyright problem. Generate test PDFs in code, as `backend/tests/pdf_factory.py` does.
7. **Don't publish.** Claude Code builds and tests. Publishing the artifact and declaring its capabilities is done by the user in a Claude chat (section 11).

---

## 3. How it works

```
 Browser (artifact page on claude.ai)
 ┌───────────────────────────────────────────────────────────────┐
 │  UI (React + TS)                                              │
 │   Library · Reader (pdf.js) · Skill map · Tutor (Explain/Check)│
 │        │                     │                                │
 │  ingest/ (pdf.js in a Worker): text, outline, thumbnails,     │
 │          page → JPEG via canvas, in-memory search index       │
 │        │                                                      │
 │  tutor/engine.ts  ← pure functions: levels, review, drills    │
 │  tutor/calls.ts   ← prompt builders + response validators     │
 │        │                                                      │
 │  platform/  (the ONLY code that touches window.claude)        │
 │    claudePlatform.ts → sample · db · assets · user            │
 │    devPlatform.ts    → local mock: IndexedDB + scripted       │
 │                        tutor replies (no network, no model)   │
 └───────────────────────────────────────────────────────────────┘
```

- **`platform/` boundary.** Define a `Platform` interface: `ask()`, `askJson()`, `limits()`, `store` (get/put/delete/list), `files` (upload/load/delete) and `userId()`. The rest of the app uses only this interface. At startup, `await claude.use(...)` for each capability. If `window.claude` is missing (local `npm run dev`, tests), use `devPlatform`. If a capability resolves to `null` on claude.ai, show the matching "unavailable" state. Don't fall back to the mock there.
- **Capabilities the published page will declare:** `{"sample": {"images": true}, "db": {}, "user": {}, "assets": {}}`. Write this to `artifact/capabilities.json` as documentation. The person publishing declares it (section 11). Code never declares it.

---

## 4. Platform facts to code against

These come from runtime contract 0.2.101. Treat them as requirements. Items marked **[verify]** are checked in phase A0.

### 4.1 Asking Claude: `sample`
- `const sample = await claude.use("sample")`. A `null` result means unavailable: hide tutor features and show a short explanation.
- Calls: `sample(input, opts)` resolves to `{text, truncated}`. `sample.json(input, opts)` resolves to the parsed value. `input` is a string, or a list of `{role: "user" | "assistant", content}` turns that **starts and ends with a user turn**.
- **No system prompt and no memory.** Each call sees only what you send. Put the skill text plus app rules in a leading user turn on every call (section 7.1).
- **Size:** at most 256 KiB of text per call. Slice page text to a few thousand characters. In chats, drop the oldest turns but never the instructions turn.
- **Images:** `opts.images: Blob[]` (JPEG, PNG, WebP or GIF). Check `(await sample.limits()).images` first for `maxCount`, `maxInputBytes` and `mediaTypes`. The platform downsizes each image to about 1.2 MP, so render pages to JPEG at about 1600 px on the long edge, quality 0.85. Images are **not re-sent** in later chat turns. If an image still matters, put its stored description in the text.
- **Streaming:** `opts.onText({text, delta})`. `text` is the whole answer so far, so assign it; never `+=`. Show "Thinking…" until the first `onText`. That wait covers the consent dialog and queueing, and can take 5 to 60 s on the default tier.
- **Stop:** create a new `AbortController` for each call and pass `signal`. Every long call gets a Stop button.
- **Model tiers:** `"quick"` for grading and small JSON, `"default"` for explanations and the vision pass, `"complex"` only behind a "Go deeper" button.
- **Cache:** on by default (5-minute replay of identical calls). Use `cache: false` for chat turns and "Regenerate". Use `cache: {gcTime: 86400000}` for the per-page vision pass.
- **Cost and consent:** every call uses the viewer's own Claude usage. The first call in a view shows a consent dialog. **Only call on an explicit user action** (or once at load with a stable prompt). Never call from a loop, a timer or an automatic whole-document pass.
- **Errors:** rejections are `{code, message, text?}`, never thrown synchronously. Branch on `code` and **never retry automatically**:
  - `not_granted`, `sampling_disabled`, `not_declared`, `capability_disabled`: hide the tutor for this view and explain why.
  - `images_unavailable`: switch to text-only mode and show a notice.
  - `rate_limited`: tell the user, keep the button so they can retry later. If `reason === "usage_limit"`, say they've reached their Claude usage limit.
  - `invalid_json`: offer "Try again".
  - `refused`: clear the partial answer.
  - `upstream_error`: keep `e.text`, mark it interrupted, offer a retry button.
  - `cancelled`: restore the idle UI silently.

### 4.2 Storage: `db` + `user`
- `const db = await claude.use("db")` and `const user = await claude.use("user")`. Keep all data under the private path `data/users/<await user.id()>/…`. Other people can't read it, not even the artifact's owner.
- Paths with an even number of segments are documents and odd ones are collections. Use the collection `data/users/<uid>` with document ids prefixed by kind (`course_…`, `doc_…`, `page_…`, `skill_…`, `attempt_…`, `mistake_…`, `review_…`). Nested collections are optional **[verify]**. Hide the layout behind `store` so it can change.
- The API: `get/set/update/delete`, `where/orderBy/limit`, `onSnapshot`. Subscribe once per query, never inside render. Allow one write at a time per document, and only write when something changed. Wrap every load in a 10 s timer that's cleared when data or an error arrives, then show a "couldn't load" state. Never reload in a loop.
- No secrets in the db. Treat everything read back as text, never markup.

### 4.3 PDFs: `assets`
- `const assets = await claude.use("assets")` gives `upload(blob)`, which resolves to `{id, url, sizeBytes, contentType}`, plus `list()` and `delete(id)`. PDFs are allowed, up to a **20 MiB cap per file**, so the v0.2 limit of 50 MB becomes 20 MB here. Store the `id` in the document row. The file is served at `"/_blob/" + id`.
- Load PDF bytes for pdf.js with `fetch(url)` **[verify]**. If that fails, cache the bytes in IndexedDB at upload time and, as a last resort, ask the user to re-select the file. Only call `delete(id)` when the user deletes the document.
- The page itself must never embed a PDF. Publishing refuses that.

### 4.4 Page sandbox rules
- `alert`, `confirm` and `prompt` don't work. Build in-page dialogs (the existing `CoursePage` uses `confirm()`, so replace it in the copy). `<a download>` and script-started downloads are blocked: offer **Copy** buttons for exports. `window.open` fails. Links to other sites are plain `<a href>`.
- **Routing:** only `#name` hashes work (ASCII letters, digits, hyphens). No `#/path`, no query strings, no pushState. Don't use react-router, because `BrowserRouter`, `HashRouter` and `?page=N` all break. Write a small hash router with these routes: `#library`, `#course-<id>`, `#doc-<id>-p<n>`, `#review`. Never use the reserved names `settings`, `sidebar`, `customize`, `upgrade`, `downloads` or `comment-*`.
- `localStorage` and IndexedDB hold only per-browser conveniences (zoom, pane widths, cached PDF bytes). Wrap them in try/catch. Durable state goes in `db`.
- Network: `fetch` to other hosts is blocked. **Bundle every library with Vite** (pdf.js, Mermaid, KaTeX, a markdown renderer, a sanitizer) so nothing loads from a CDN at runtime. Load the pdf.js worker as one of the page's own files (`new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url)`, as `frontend/src/components/PdfCanvas.tsx` already does).
- Build output is a folder of files (`artifact/dist/`, Vite `base: './'`) with `index.html` at the top, published as a multi-file artifact. Budget: no single file over 16 MiB and the whole of `dist/` under 30 MiB.
- Never render model output or db text as raw HTML. Render markdown through a sanitizer and set text with `textContent`. Validate every Mermaid, KaTeX and visual spec before rendering, and show the source as code if it fails.

---

## 5. What changes from v0.2

| Area | v0.2 (local app) | Artifact Edition |
|---|---|---|
| Model access | Backend calls the Claude API with `ANTHROPIC_API_KEY` | `claude.use("sample")` in the page, on the user's Claude plan. No key. |
| Backend | FastAPI + SQLite | None. Browser + artifact `db` + `assets`. |
| Ingest (F-02) | PyMuPDF on a worker | pdf.js in a Web Worker: text per page, outline (bookmarks, else large-font headings: port the heuristic from `backend/app/ingest/pipeline.py`), thumbnails, visual-heavy flag (operator list: image and path counts). Page text is **re-extracted on open, not stored**. |
| Page renders (F-28) | PNG files at 150 DPI on disk | Rendered on demand to canvas and turned into a JPEG Blob for the tutor. Not stored. |
| Search (F-03) | SQLite FTS5 | In-memory index per course (MiniSearch or a small inverted index), built on open. |
| Vision pass | Whole document at ingest | **Lazy and per page:** runs when the user opens the tutor on a page or presses "Explain this page". The result is cached in `db` with `promptVersion`, so each page costs one call, ever. |
| Upload limit (F-01) | 50 MB | 20 MB per PDF (assets cap). Reject larger files and explain why. |
| Leveling / review | `engine.py` (planned) | `artifact/src/tutor/engine.ts`, same rules (section 6), test vectors in JSON. |
| Docker / CI phase | Phase 6 | Dropped for this edition. Optional later, only with the user's OK, because it would touch files outside `artifact/`. |
| Hebrew / RTL | Next priority | Same priority. Teaching language: follow the user (D4). |

Every other F-xx in v0.2 still applies. Where v0.2 says "backend", do the same thing in the browser.

New requirements:
- **A-01 Usage awareness.** A small header note reads "Tutor uses your Claude plan". Show how many tutor calls this session made. Never start a call without a click, except the one documented load-time call (none in v1).
- **A-02 Graceful absence.** In every state where `sample`, `db`, `assets` or images are unavailable, the reader still works and the reason is shown in one line.
- **A-03 Dev mock.** `devPlatform` answers every call type with scripted fixtures (`artifact/src/platform/dev/fixtures/`), with fake latency and streaming. A dev-only panel can force each error code so the error UI can be tested.
- **A-04 Platform check page.** See phase A0.

---

## 6. Tutor engine (`artifact/src/tutor/engine.ts`)

Pure TypeScript with no I/O, fully unit-tested. These rules come from `socratic_tutor.md` ("Leveling rules", "Teaching loop", "Spaced review"). Re-read that file and follow it where this summary is unclear.

- Levels run from 0 to 5 per subskill. **Promote** after **two correct answers in a row at the next level**, using no more than a nudge-level hint.
- **Demote one level** when the user fails the same kind of question twice, and log the misconception.
- **Level 5** requires passing an adversarial question.
- Target level: 3 by default, 4 in `exam` and `interview` modes.
- **Interleave review:** every 4 to 5 questions, pick one question on an earlier subskill.
- **Review queue:** subskills at level 3 or higher are due after about 1, 3, 7 and 14 days. A correct answer moves an item to the next interval; a miss sends it back to the first.
- **Overall** = mean level ÷ 5, as a percentage.
- The model never sets levels. It returns a grading object (section 7.2 d) and `engine.applyGrade(state, grade)` returns the new state.
- Put test cases in `artifact/src/tutor/engine.vectors.json` (input state + grade → expected state) and run them in Vitest. The same file can later drive a Python `engine.py` without changing this one.

---

## 7. Tutor calls

### 7.1 Prompt assembly (every call)
1. **Leading user turn:** the skill text with its frontmatter stripped (port `_strip_frontmatter` from `backend/app/tutor/prompts.py`), then an **App rules** block:
   - "You are running inside StudyDesk. The app tracks levels, the skill map and review dates. Don't print the skill map or decide levels."
   - "When asked for JSON, reply with only that JSON."
   - "Cite pages as [p.N]."
   - "Diagrams: fenced `mermaid` blocks. Math: `$…$` / `$$…$$` (KaTeX)."
   - Course mode, teaching language, and current levels for the relevant subskills.
2. **Context:** document name, page number, page text (up to about 6,000 characters), and the cached vision summary for this page if there is one.
3. **The request** (below). Attach the current page JPEG via `images` when the call needs to see the page.

Keep prompt builders in `tutor/calls.ts`, each with a `PROMPT_VERSION`. Validate every JSON reply by hand (check fields, coerce types). If a reply is invalid, show "Try again" and don't save anything.

### 7.2 Calls

| # | Call | API | Tier / cache | Returns |
|---|---|---|---|---|
| a | Vision pass for one page | `sample.json` + page image | default, `gcTime` 24 h, stored in db | `{summary, figures:[{id, kind: diagram\|chart\|table\|formula\|code\|photo\|other, bbox:[x,y,w,h] in 0–1, caption, whatItShows, explanation, keyTerms[]}], ocrText?}` |
| b | Skill map for a document | `sample.json`, outline + first lines of each page | default, stored in db | `{subskills:[{name, parent?, pages:[n]}]}`. Merged into the course map. |
| c | Explain (page, selection or figure) | `sample` streaming + page image | default; "Go deeper" = complex | Markdown with [p.N] cites, Mermaid and KaTeX allowed |
| d | Check question | `sample.json` (+ image if the question is about a figure) | default, `cache: false` | `{question, kind, targetLevel, expected, rubric, figureId?}` |
| e | Grade an answer | `sample.json` | quick, `cache: false` | `{verdict: correct\|partial\|wrong, hintLevelUsed: 0-3, sameKindAsLastFail: bool, misconception?, feedback}` |
| f | Ask about selection (F-14) | `sample` chat turns | default, `cache: false`, last ~10 turns | Markdown |

Clicking an [p.N] cite jumps the reader to that page. Clicking a figure's bbox overlay opens call (c) for that figure.

---

## 8. Data (in `db`, under `data/users/<uid>`)

| Kind (id prefix) | Fields |
|---|---|
| `course_<id>` | name, mode, deadline?, teachingLanguage, createdAt, lastOpenedAt |
| `doc_<id>` | courseId, filename, assetId, sizeBytes, pageCount, outline[], lastPage, createdAt |
| `page_<docId>_<n>` | docId, n, visualHeavy, vision (call a result), promptVersion |
| `skill_<courseId>_<slug>` | courseId, name, parent?, pages[], level, streak, failsByKind{}, updatedAt |
| `attempt_<ts>` | skillId, question, kind, answer, grade, levelBefore/After, at |
| `mistake_<ts>` | skillId, question, answer, misconception, pages[], open |
| `review_<skillId>` | skillId, intervalIndex (0–3 = 1, 3, 7, 14 days), due (local date) |

No page text and no images are stored in the db. Ids come from `crypto.randomUUID()`. Dates use the local date, not `toISOString()`.

---

## 9. UI

Same three-pane layout as v0.2: **skill map** on the left, **reader** in the middle, **tutor** (Explain / Check tabs) on the right. Under 900 px the panes become tabs. Copy and adapt `LibraryPage`, `CoursePage`, `ReaderPage`, `UploadDropzone`, `Snippet`, `format.ts` and `reader.ts` from `frontend/src`, with these changes:

- Replace `confirm()` with an in-page dialog.
- Replace react-router and `?page=N` with the hash router.
- Replace the API client with `Platform`.
- Keep the reader keyboard shortcuts.
- Visual-heavy pages get a "Figures" button that shows bbox overlays once the vision pass has run.

Show light and dark themes, follow `data-theme` on the root element, and keep focus states visible.

---

## 10. Phases

Do one phase at a time, then stop. At the end of each phase: run `npm test`, `npm run lint` and `npm run build` in `artifact/`, plus `make test` and `make lint` at the root. Commit to `artifact-edition` with the IDs in the message, then tell the user how to run it.

| Phase | Scope | Done when |
|---|---|---|
| **A0** Scaffold + platform check | Branch; `artifact/` with Vite + React + TS (same versions as `frontend/`), Vitest, oxlint; `artifact/.gitignore` (`node_modules/`, `dist/`); `Platform` interface + `devPlatform` + `claudePlatform`; copy this spec to `artifact/SPEC.md`; README for the folder. **Platform check page** (`artifact/check/index.html`, built by `npm run build:check` into `artifact/dist-check/`): one button per test, each with a result row and a "Copy results" button. Tests: each `claude.use()` resolves; `sample.limits()`; one tiny text `sample`; one `sample` with a small generated PNG; db write → read → delete under `data/users/<uid>`, with and without a nested collection; `assets.upload` of a tiny generated PDF → `fetch(url)` → pdf.js opens it → `assets.delete`; pdf.js worker starts. | Builds and all tests pass. The user publishes the check page (section 11) and pastes the results back, and Claude Code records the decisions in `artifact/PLATFORM-NOTES.md`. |
| **A1** Library + reader | F-01 (20 MB), F-02 in a worker, F-03 (pdf.js reader, outline, thumbnails, in-memory search, zoom, keys, `#doc-<id>-p<n>`), F-13 last page in db, A-02, A-03. | Works under `npm run dev` with the mock. Tests cover outline heuristic, search, hash router, store. Published build opens an uploaded PDF after a page reload. |
| **A2** Skill map + explain + vision | Calls a, b, c, f; figure overlays; [p.N] jumps; A-01; error states for every code. | On a real lecture PDF with a diagram, a chart, a table, a formula and a code screenshot (kept out of git), every figure gets a full explanation in the published artifact. |
| **A3** Check + engine | `engine.ts` + vectors **first**, then calls d and e, attempts, mistakes log, levels in the skill map, drill selection, interleaving. | Engine tests pass. A check session promotes and demotes per the rules. |
| **A4** Review + polish | Review screen (`#review`), cram mode, session-end summary (copyable), mobile layout, empty states, usage note, Hebrew RTL text. | The whole loop works on desktop and phone in the published artifact. |

---

## 11. Publishing (done in a Claude chat, not by Claude Code)

Claude Code can't publish artifacts. After a phase is pushed to `artifact-edition`:
1. Open a Claude chat and say: *"Publish the StudyDesk artifact edition from branch `artifact-edition` of igal10502/socratic-tutor"* (or *"…the platform check page"* for A0).
2. That chat clones the branch, runs `npm ci && npm run build` in `artifact/`, publishes `artifact/dist/` as a multi-file artifact, and declares the capabilities from `artifact/capabilities.json`.
3. Later phases republish to the same artifact, so the db data and uploaded PDFs are kept.

The artifact starts private to the user. Keep it that way: the tutor runs on whoever is viewing, but the uploads and db are set up for one person.

---

## 12. Open decisions (defaults apply if the user doesn't answer)

| # | Question | Default |
|---|---|---|
| DA-1 | Keep the local FastAPI app? | Yes. Paused after Phase 1, untouched. Can be resumed later with a key. |
| DA-2 | Model tiers | quick = grading, default = explain/vision/questions, complex = "Go deeper" only |
| DA-3 | PDF size limit | 20 MB (assets cap) |
| DA-4 | Teaching language | Follow the language the user writes in |
| DA-5 | Who can use it | Only the user (private artifact) |

---

## 13. Kickoff prompt for Claude Code

```
Read ARTIFACT-EDITION-SPEC.md (this file) and StudyDesk-Spec.pdf (v0.2).
We are building the Artifact Edition: the tutor runs through Claude
artifacts' claude.use("sample") on my Claude plan. No API key, ever.

Rules:
- Follow section 2 exactly: new branch artifact-edition, only create
  files under artifact/, change nothing else, never touch main.
- Run make test and make lint at the repo root before every commit;
  they must still pass.
- Do phase A0 only, then stop and tell me how to get the platform
  check page published. Wait for my results before starting A1.
- After each later phase, stop, show me how to run it with the dev
  mock, and check it against that phase's "Done when".
- Never commit PDFs or anything from data/. The repo is public.
- Reference F-xx / A-xx IDs in commit messages.
```
