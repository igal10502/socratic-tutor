# StudyDesk

Study your course material with an AI tutor built on the **socratic-tutor** skill. Drop in
lecture PDFs, slides and notes, read them next to a tutor that explains every page
(text *and* pictures), check yourself with questions, build skill maps, and review with
spaced repetition.

| Edition | Folder | Where it runs | AI |
| --- | --- | --- | --- |
| **Desktop app** (main) | [`desktop/`](desktop/) | Windows app | Claude, Gemini, ChatGPT or a local model, your choice per task. No API keys. |
| **Web edition** | [`artifact/`](artifact/) | A Claude artifact on claude.ai | Claude, on the viewer's own plan |

Both editions share the same app code and the same tutor prompt, [`prompts/socratic_tutor.md`](prompts/socratic_tutor.md).

## Desktop app

- **Pick an AI for each task**: explanations, chat, quizzes, skill maps, reading page
  pictures, animated visuals.
- **One-click connect**: Install, Sign in and Test buttons for every AI.
- **Animate it**: any explanation becomes a step-by-step animation (sandboxed).
- **Updates built in**: check, download and install from inside the app.
- Everything stays on your PC.
- **Hardened**: sandboxed renderer, locked-down AI tools, isolated visuals, Electron fuses
  ([SECURITY.md](SECURITY.md)).

**Get it:** [latest release](https://github.com/igal10502/socratic-tutor/releases/latest) ·
**Build it / how it works:** [desktop/README.md](desktop/README.md)

## Web edition

The same app published as a Claude artifact: no install, runs in the browser, uses the
viewer's Claude plan. Build and publish notes: [artifact/README.md](artifact/README.md),
spec: [artifact/SPEC.md](artifact/SPEC.md).

## Repository layout

One codebase, two editions. The app itself (pages, reader, tutor, storage interface, AI
panel) lives once in `app/`; each edition adds only its own entry, build settings and
platform pieces.

```
app/         the shared app: React + TypeScript source (app/src) and dev fixtures
desktop/     Windows app: Electron main process (electron/), packaging, desktop tests
artifact/    claude.ai web edition: build settings and its platform check page
prompts/     the socratic-tutor prompt both editions are built with
.github/     CI, Dependabot, and the release workflow for the desktop installer
SECURITY.md  threat model and defences
```

## Working on it

```powershell
npm.cmd install                  # once, at the repo root (installs for both editions)
npm.cmd test                     # tests for the shared app code
npm.cmd run typecheck            # type-check both editions
npm.cmd run app -w desktop       # build and open the desktop app
npm.cmd run dev -w artifact      # web edition with a mock Claude, in the browser
```

## Tech

React 19, TypeScript, Vite, Tailwind, pdf.js, KaTeX, Mermaid · Electron, electron-builder,
electron-updater · Claude Code CLI, Antigravity CLI, Codex CLI, Ollama · Vitest.
