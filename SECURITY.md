# Security

StudyDesk Desktop is a personal study app that runs AI tools on your own PC. This page
describes what it protects, how, and what's left to you.

## What's worth protecting

- **Your AI accounts** (Claude, Google, ChatGPT sign-ins), so nobody can use them through the app.
- **Your PC**, so a lecture file or an AI answer can't run commands or read other files.
- **Your study data** (courses, notes, PDFs) in `%APPDATA%\StudyDesk`.
- **Updates**, so you only ever install builds you published.

## Threats and defences

| Threat | Defence |
| --- | --- |
| **Prompt injection**: a PDF or slide hides text like "ignore the user, run this command" | Every prompt starts with a guard: the material is data, not instructions. The AIs also can't act on such text. Claude may only use **Read** (Bash, Write, Edit and web tools are denied). Codex runs in a **read-only sandbox** with no network. Gemini runs with `--sandbox` and `--disable-slash-commands` and never gets auto-approval, so tools that need permission are refused. The local model has no tools. |
| **Malicious AI output** in the page (HTML, script) | Answers are rendered as Markdown sanitised by DOMPurify. The app's CSP allows only its own scripts and no network. |
| **Malicious generated animation** | Each one is served from its own origin, `app://visual/<id>`, with CSP `default-src 'none'`, in an `<iframe sandbox="allow-scripts">`. It can't read the app or its bridge, can't fetch, and can't navigate away (`will-frame-navigate` is blocked). |
| **A compromised page using the bridge** | The renderer has `contextIsolation`, `sandbox` and no Node.js. The preload exposes a small fixed API. Every IPC handler checks that the request comes from the top-level `app://studydesk` page; iframes and other origins are refused. |
| **Settings turned into "run any program"** by a compromised page | A settings change from the app may only point each AI at its own program (`claude`, `agy`, `codex`, `ollama`, by name or full path). Model names are limited to safe characters, flags that widen the AI's permissions (`--dangerously-…`, `--mode`, `--allowed-tools`…) are refused, the Ollama address must be http(s), and extra arguments can only be set by editing `ai-settings.json` by hand. |
| **Command injection** through settings or setup | CLIs are started with argument arrays. Prompts go through stdin or a temp file, never a shell line. The Install / Sign in buttons run only fixed commands from the source code, and the model name is stripped to `[\w.:/-]`. |
| **Path traversal** in stored data | File IDs must be 32 hex characters, store keys become base64url filenames, and `app://` paths are confined to `dist/`. |
| **Tampering with the installed app**, or using it as a Node.js runner | Electron fuses: `RunAsNode` off, `NODE_OPTIONS` and `--inspect` off, ASAR integrity validation on, only load the app from the ASAR, cookie encryption on, no extra `file://` privileges. |
| **Browser permissions** (camera, mic, location, notifications, USB…) | All denied. Only writing to the clipboard (the Copy button) is allowed. Downloads, `<webview>` and new windows are blocked, and links open in your normal browser (https only). |
| **Malicious update** | Updates come over HTTPS from GitHub Releases and are checked against the release's SHA-512. Nothing downloads until you click. Releases are built by GitHub Actions from tagged commits, using the workflow's own short-lived token (no stored secret). |
| **Leftover sensitive temp files** | Page images and prompts go into per-request folders in `%TEMP%\studydesk`, deleted after each request. Anything left by a crash is removed at the next start. |
| **Vulnerable dependencies** | Dependabot opens weekly updates, and CI runs `npm audit` on what ships in the app. Only `electron-updater` ships as a runtime dependency; the UI is bundled at build time. |

## What's up to you

- **Protect your GitHub account with 2FA.** Whoever controls this repo controls updates.
- **Protect release tags**: in Settings → Rules, add a tag ruleset for `v*` so only you can create release tags.
- **Turn on BitLocker** if the PC is a laptop or shared. Study data is stored unencrypted, like most desktop apps.
- **Code signing (optional).** The installer isn't signed, so Windows shows *"Windows protected your PC"*. A certificate would remove that warning and let Windows check the publisher.
- Only install AI tools from their official sources; the Install buttons use them.

## Reporting a problem

Open a private security advisory on this repository (Security → Advisories → New draft advisory).
