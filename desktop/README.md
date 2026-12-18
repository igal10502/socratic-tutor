# StudyDesk (desktop)

Your StudyDesk, as a real Windows app. Open your lecture PDFs, slides and notes;
**Claude** writes the explanations, quizzes and skill maps, and **Gemini** turns any
explanation into an **animated, step-by-step visual**.

**No API keys.** StudyDesk runs the AI tools you are already signed in to on your PC:

| Job | Tool it runs | Signed in with |
| --- | --- | --- |
| Explanations, Ask, Check, skill maps, steps | **Claude Code CLI** (`claude -p`) | your Claude subscription |
| Animated visuals ("Animate it") | **Antigravity CLI** (`agy -p`) | your Google account (free, or Google AI Pro) |

> Why Antigravity and not Gemini CLI? On June 18 2026 Google moved free and Google AI Pro
> access from Gemini CLI to the Antigravity CLI. Gemini CLI now needs a paid licence or an API key.

Everything you add stays on this PC, in `%APPDATA%\StudyDesk` (AI button → *Open data folder*).

---

## 1. One-time setup (Windows)

Open **PowerShell** and do these in order.

**a. Node.js 20+** (needed to build the app)
```powershell
winget install OpenJS.NodeJS.LTS
```
Close and reopen PowerShell afterwards.

**b. Claude Code** — you already have it. Check you're signed in:
```powershell
claude -p "say hi"
```
If it asks you to log in, run `claude` once, choose your Claude account, then `/exit`.

**c. Antigravity CLI** (for the Gemini animations)
```powershell
irm https://antigravity.google/cli/install.ps1 | iex
agy login
agy -p "say hi"
```
`agy login` opens your browser — sign in with your Google account.

## 2. Build and run

```powershell
cd path\to\socratic-tutor\desktop
npm install
npm run app        # build + open the app
```

To get a normal installer with a Start-menu shortcut:
```powershell
npm run dist
```
That makes `release\StudyDesk Setup 1.0.0.exe` (installer) and
`release\StudyDesk-portable-1.0.0.exe` (no install needed).

## 3. Using it

1. Click the **AI** button (bottom right). Both dots should be green. Press **Test Claude** and **Test Gemini**.
2. Create a course, drop in your PDFs/PowerPoints, open one.
3. In the **Explain** tab press **Explain this page** — Claude explains it (it also *sees* the page image).
4. Under the explanation, in **Animated visual**, optionally type what to focus on
   (e.g. *"the ready queue at each step"*) and press **Animate it**.
   Gemini draws a step-by-step animation with Play / Back / Next. **Full screen** for a big view.
   Visuals are saved, so reopening the same explanation shows it instantly.

Keys in the visual: **Space** play/pause, **← →** step.

## How it works (for your CV)

```
 React app (renderer, sandboxed)          Electron main process               Your PC
 ───────────────────────────────          ─────────────────────               ───────
 Platform interface  ──IPC (preload)──▶   electron/ai.cjs ──spawn──▶  claude -p  (stream-json)
   ask / askJson / store / files                          ──spawn──▶  agy -p     (HTML visual)
 VisualPanel  ◀── app://visual/<id>  ◀──  strict-CSP origin for each visual
```

- `src/platform/desktopPlatform.ts` — the same `Platform` interface the artifact used
  (`claudePlatform.ts`), so the whole app runs unchanged on top of local files + CLIs.
- `electron/ai.cjs` — runs the CLIs. Prompts go in on **stdin** / a temp file, never on a shell
  line. Claude may use only the **Read** tool (to look at the page images); Bash, Write, Edit and
  web tools are blocked. Output is streamed (`--output-format stream-json`).
- **Visual sandbox** — Gemini's HTML is served from its own `app://visual/` origin with a CSP of
  `default-src 'none'` and shown in an `<iframe sandbox="allow-scripts">`: it can animate, but it
  can't touch the network, your files or the app.
- The app window: `contextIsolation`, `sandbox`, no Node in the page, a CSP, and links open in
  your normal browser.

### Model tiers
Quick calls → `haiku`, normal → `sonnet`, **Go deeper** → `opus`. Change them in
`%APPDATA%\StudyDesk\ai-settings.json`.

### If something's off
- **Red dot for Claude/Gemini**: the app couldn't find the command. In the AI panel set
  *Command* to the full path (find it with `where.exe claude` / `where.exe agy`), Save, restart.
- **Gemini test fails but `agy -p "hi"` works in PowerShell**: your `agy` version may want
  different flags. Edit *Arguments* in the AI panel (default `["-p", "{prompt}"]`; `{prompt}` is
  replaced by the instruction).
- **"Your Claude session expired"**: run `claude` once in PowerShell and log in again.
- **Usage limit**: the app uses your normal Claude / Google plan limits.

## Development

```powershell
npm run app:dev       # hot-reload: Vite + Electron
npm test              # unit tests (Vitest)
npm run test:bridge   # checks electron/ai.cjs against fake claude/agy programs
```

`docs/` holds copies of the artifact-edition spec and notes. The tutor prompt is read at build
time from `../backend/prompts/socratic_tutor.md`, shared with the other editions. Keep this for your own use: it runs
your personal Claude and Google sign-ins, so don't hand out builds that use your account.
