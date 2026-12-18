# StudyDesk

A local PDF study dashboard built on the **socratic-tutor** skill: drop in course
PDFs, read them next to a tutor that explains every page (text *and* visuals),
check your understanding with questions, and track mastery per subskill with
spaced review.

> **New: desktop app** — [`desktop/`](desktop/) is StudyDesk as a Windows app (Electron).
> Claude (via the Claude Code CLI) writes the explanations and Gemini (via the Antigravity CLI)
> draws animated visuals, using your own sign-ins: **no API keys**. See
> [desktop/README.md](desktop/README.md).

Status: **Phase 1 (library + reader)** done. See `StudyDesk-Spec.pdf` section 12
for the phase plan.

| Phase | Requirements | State |
|---|---|---|
| 0 Scaffold | monorepo, FastAPI + Vite, SQLite, `make dev` | done |
| 1 Library + reader | F-01, F-02, F-03, F-13 (documents), F-28 | done |
| 2 Skill tree + explain | F-04 to F-06, F-12, F-29 to F-32 | next |

## Requirements

- Python 3.12+
- Node.js 20+ (LTS)
- GNU make (Windows: `winget install ezwinports.make`)

## Quick start

```sh
make setup   # backend/.venv + pip install, npm install, .env from .env.example
make dev     # API on :8000, web on :5173 (opens the browser)
```

Add your `ANTHROPIC_API_KEY` to `.env`. Without a key the reader still works;
only the tutor needs the API.

| Command      | What it does                         |
|--------------|--------------------------------------|
| `make dev`   | Both servers; the API restarts when `backend/app` or `backend/prompts` change; Ctrl+C stops both |
| `make test`  | pytest (backend) + Vitest (frontend) |
| `make lint`  | ruff + oxlint + `tsc -b`             |
| `make format`| ruff format + autofix                |

API docs: http://localhost:8000/docs · Health: http://localhost:8000/health

## Using it (Phase 1)

1. **Library** (`/`): create a course (name, mode, optional exam date).
2. **Course** (`/courses/:id`): drag PDFs onto the drop zone (several at once,
   up to 50 MB each). Each one is ingested in the background: text, outline and
   search index first, then every page is rendered to a PNG at 150 DPI plus a
   thumbnail. You can open a PDF while it is still rendering.
3. **Reader** (`/documents/:id`): outline, page thumbnails and full-text search in
   the sidebar; PDF view (pdf.js, selectable text) or Image view (the stored page
   render, which is what the tutor will see). Reopening a document returns to the
   last page; `?page=N` links open a specific page.

Reader keys: `←`/`→` (or `j`/`k`, PageUp/PageDown) page, `Home`/`End`,
`+`/`-`/`0` zoom, `Ctrl+F` or `/` search.

**Outline:** PDF bookmarks when the file has them, otherwise one entry per page
heading (the line set clearly larger than the page's body text), which is what
most slide decks need.

**Database changes:** there are no migrations yet. If a later phase changes a
table, stop `make dev` and delete `data/` (your uploaded PDFs live there too).

## Layout

```
backend/
  app/
    main.py          FastAPI app, routers
    config.py        settings from .env
    db.py            SQLite engine (SQLModel), FTS5 check
    models.py        tables (spec section 9), added per phase
    ingest/
      pipeline.py    text, outline, visual-page flags, page PNGs + thumbnails
      jobs.py        background ingest worker; resumes interrupted jobs at startup
    vision/          figure detection, vision pass, crops (Phase 2)
    tutor/
      prompts.py     loads prompts/socratic_tutor.md as the system prompt
      retrieval.py   FTS5 page search
      engine.py      leveling, drill selection, review scheduling (Phase 3)
    routers/         health, courses (+ upload), documents (+ pages, images, search)
  prompts/socratic_tutor.md   copy of the socratic-tutor SKILL.md
  tests/             pytest
frontend/
  src/
    lib/api.ts       typed API client (calls /api/*, proxied to :8000)
    pages/           LibraryPage, CoursePage, ReaderPage
    components/      UploadDropzone, PdfCanvas (react-pdf), Snippet, Layout
    App.tsx          routes
data/                git-ignored: pdfs, page PNGs, figure crops, db
scripts/             setup.py, dev.py (called by make)
```

## Rules of the codebase

- The tutor's behaviour lives only in `backend/prompts/socratic_tutor.md`.
  Update the skill by replacing that file; don't hard-code tutor behaviour in
  other prompts.
- Levels, promotion/demotion and review intervals are computed in
  `backend/app/tutor/engine.py`, not by the LLM, and are unit-tested.
- Secrets stay in `.env`; `data/` is never committed.
- Commit messages reference requirement IDs (e.g. `F-01`).
