# StudyDesk Desktop

StudyDesk as a Windows app. Open your lecture PDFs, slides and notes and study them with
an AI tutor that explains every page (pictures included), quizzes you, builds skill maps,
and turns explanations into **animated, step-by-step visuals**.

**No API keys.** StudyDesk runs the AI apps you're already signed in to on your PC, and
**you choose which AI does which task**.

| AI | Runs through | Signed in with |
| --- | --- | --- |
| **Claude** | Claude Code CLI (`claude -p`) | your Claude subscription |
| **Gemini** | Antigravity CLI (`agy -p`) | your Google account (free or Google AI Pro) |
| **ChatGPT** | Codex CLI (`codex exec`) | your ChatGPT plan |
| **Local model** | Ollama on your PC | nothing: free and offline |

> Why Antigravity and not Gemini CLI? On June 18 2026 Google moved free and Google AI Pro
> access from Gemini CLI to the Antigravity CLI.

Your courses, files and settings stay on your PC in `%APPDATA%\StudyDesk`.

---

## Install

**Normal users:** download `StudyDesk Setup x.y.z.exe` from the
[latest release](https://github.com/igal10502/socratic-tutor/releases/latest) and run it.
Windows may say *"Windows protected your PC"* (the app isn't code-signed): click
**More info → Run anyway**.

**From source:**
```powershell
winget install OpenJS.NodeJS.LTS      # once; then reopen PowerShell
cd socratic-tutor
npm.cmd install                        # once, at the repo root (npm workspaces)
cd desktop
npm.cmd run app                        # build and open
npm.cmd run dist                       # make release\StudyDesk Setup x.y.z.exe
```
If PowerShell says *running scripts is disabled*, either use `npm.cmd` as above or run
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

## Connect your AIs (one click each)

Click **AI & tasks** (bottom right) → **Your AIs**. Each AI has:

- **Install**: opens a PowerShell window that installs it (Claude Code, Antigravity, Codex or Ollama).
- **Sign in**: opens a window where you sign in with your account in the browser
  (for the local model: **Download model**).
- **Test**: sends one tiny request. A green **Connected** means it works.
- **Advanced**: command path, model, and extra options.

You only need one AI to start. The card turns green by itself when setup finishes.

## Choose who does what

**AI & tasks → Who does what** lets you pick the AI for each task:

| Task | Where it shows up |
| --- | --- |
| Explanations | Explain page / selection / figure, Steps |
| Ask (chat) | Questions about a selection |
| Quizzes & grading | Check, practice, exam mode |
| Skill maps & study aids | Skill map, flashcards, cheat sheets, search by meaning |
| Reading page pictures | Find figures on a page (needs an AI that can see images) |
| Animated visuals | **Animate it** under every explanation |

Quick setups: *Claude + Gemini visuals* (default), *Mix the best of each*,
*Everything on Claude*, *Free & offline*. Changes apply to the next request.

## Updates

**AI & tasks → Updates** → **Check for updates** → **Download update** →
**Restart & install**. StudyDesk also checks quietly when it starts and shows an
**Update** badge on the button. A downloaded update also installs the next time you close
the app. Your courses and settings are kept.

Updates work in the installed app (not the portable .exe, and not `npm run app`).

### Publishing a new version (maintainer)

Updates are this repo's GitHub Releases (the repo is public, so the app downloads them
without any key). **Merging code doesn't create an update. A release does:**

1. Bump `"version"` in `desktop/package.json` (e.g. `1.0.6`) and merge it.
2. Tag that commit and push the tag:
   ```powershell
   git pull
   git tag v1.0.6
   git push origin v1.0.6
   ```
   The **Desktop release** workflow tests, builds the installer and publishes the release.
   Installed apps see it under **Check for updates**.

## Back up your courses

**AI & tasks → Backup → Save a backup…** writes one `.studydesk` file with all your courses, notes, progress and PDFs. Use **Restore from a backup…** to bring them back, or to move StudyDesk to another PC.

- Restoring adds what is in the backup and keeps everything that is only on this PC.
- If something is both on this PC and in the backup, the backup's copy is used. The version on this PC is saved first to `backups/` in the data folder, and you can restore that file to undo.
- Your AI choices are not included. The file is a normal zip.

## How it works

```
 React app (sandboxed renderer)            Electron main process              Your PC
 ──────────────────────────────            ─────────────────────              ───────
 Platform interface ──IPC (preload)──▶     electron/ai.cjs  ── task router ─▶ claude -p    (stream-json)
   ask / askJson / store / files             routes[task] → provider        ─▶ agy -p       (request.md)
   (each call tagged with its task)                                         ─▶ codex exec   (read-only sandbox)
                                                                            ─▶ Ollama HTTP  (127.0.0.1)
 VisualPanel ◀── app://visual/<id> ◀──     strict-CSP origin per visual
 AI & tasks  ◀── status / setup / test     electron/updater.cjs ─▶ GitHub Releases (electron-updater)
```

- `src/platform/desktopPlatform.ts`: the same `Platform` interface as the web edition's
  `claudePlatform.ts`, so the whole app runs unchanged on top of local files + CLIs.
- `src/tutor/client.ts`: tags every call with its task (`explain`, `chat`, `check`,
  `organize`, `read`, `visuals`).
- `electron/ai.cjs`: one runner per AI. Prompts go in on stdin or a temp file, never on a
  shell line. Claude may only use **Read** (to see page images); Codex runs in a
  **read-only sandbox**; setup windows run only fixed install/login commands.
- **Visual sandbox**: generated HTML is served from its own `app://visual/` origin with
  `default-src 'none'` in an `<iframe sandbox="allow-scripts">`. It can animate but can't
  reach the network, your files or the app.
- App window: `contextIsolation`, `sandbox`, no Node in the page, a CSP, IPC sender checks,
  Electron fuses, and every browser permission denied. See [SECURITY.md](../SECURITY.md).

## Performance

- **Saved answers**: requests the app marks as reusable (figures on a page, page
  explanations, steps) are answered instantly from disk the second time, with no AI usage.
  **Regenerate** always asks again and replaces the saved answer. Answers are kept up to 7 days
  (figures 1 day), at most 800 answers / 80 MB, least recently used removed first. See
  "Saved answers … Clear" at the bottom of AI & tasks.
- **Fast / Thorough**: *Fast* asks Gemini and ChatGPT for low reasoning effort too
  (Claude uses a quicker model).
- **Light app**: heavy parts (PDF engine, diagrams, Office import) load only when used. Only
  English and Hebrew language packs ship. Installer uses maximum compression. No spell-check
  dictionary downloads. Starts in under a second.
- **AI & tasks** reuses its AI check for 30 s; **Check again** forces a fresh one.

## Security

The renderer is sandboxed with no Node.js, and every IPC request is checked to come from the
app's own page. Each AI is locked down: Claude can only Read, Codex runs read-only, and Gemini
is sandboxed. Generated visuals run in an isolated origin with no network. Electron fuses
block tampering, and all browser permissions are denied. The threat model and the full list of
defences are in [SECURITY.md](../SECURITY.md).

## Troubleshooting

- **Red dot / "Not installed" after installing**: press **Check again**. Still red? Run
  `where.exe claude` (or `agy`, `codex`) and paste the path into **Advanced → Command**.
- **"Your sign-in expired"**: press **Sign in again** for that AI.
- **Gemini answers with nothing**: some Antigravity versions print nothing when run from an
  app. Set **Advanced → Arguments** to `["-p","{prompt}","--output-format","json"]`.
- **Local model is slow or can't see pictures**: pick a vision model in **Advanced → Model**
  (e.g. `gemma3:4b`, `qwen2.5vl:7b`), or route **Reading page pictures** to another AI.
- **Usage limit reached**: route that task to a different AI for now.

## Development

The app's pages and logic are shared with the web edition and live in `../app/src`. This
folder holds what's desktop-only: the Electron main process (`electron/`), packaging, and
the desktop checks. Install once at the repo root (`npm.cmd install`), then from here:

```powershell
npm.cmd run app:dev       # hot reload: Vite + Electron
npm.cmd run test:bridge   # every AI runner against fake claude/agy/codex/Ollama, settings checks
npm.cmd run test:main     # storage, atomic writes, IPC sender check (main process)
```

From the repo root: `npm.cmd test` (shared app tests), `npm.cmd run typecheck`, and
`npm.cmd run test:pdf` (2 pdf.js test files that need browser features Node.js lacks, so
they fail in Node today).

The tutor prompt is shared with the web edition: `../prompts/socratic_tutor.md`.
This app uses your personal sign-ins, so don't hand out builds that are signed in as you.
