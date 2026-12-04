# StudyDesk

A local PDF study dashboard built on the **socratic-tutor** skill: drop in course
PDFs, read them next to a tutor that explains every page (text *and* visuals),
check your understanding with questions, and track mastery per subskill with
spaced review.

Status: **Phase 0 (scaffold)**. See `StudyDesk-Spec.pdf` section 12 for the phase plan.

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
| `make dev`   | Both servers with reload; Ctrl+C stops both |
| `make test`  | pytest (backend) + Vitest (frontend) |
| `make lint`  | ruff + oxlint + `tsc -b`             |
| `make format`| ruff format + autofix                |

API docs: http://localhost:8000/docs · Health: http://localhost:8000/health

## Layout

```
backend/
  app/
    main.py          FastAPI app, routers
    config.py        settings from .env
    db.py            SQLite engine (SQLModel), FTS5 check
    models.py        tables (spec section 9), added per phase
    ingest/          PyMuPDF extraction, page rendering, OCR, chunking
    vision/          figure detection, vision pass, crops
    tutor/
      prompts.py     loads prompts/socratic_tutor.md as the system prompt
      engine.py      leveling, drill selection, review scheduling (Phase 3)
    routers/
  prompts/socratic_tutor.md   copy of the socratic-tutor SKILL.md
  tests/             pytest
frontend/
  src/
    lib/api.ts       typed API client (calls /api/*, proxied to :8000)
    App.tsx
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
