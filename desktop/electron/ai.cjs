// Runs the AI command-line tools you are already signed in to. No API keys:
//   Claude  -> Claude Code CLI      (`claude -p`), signed in with your Claude subscription
//   Gemini  -> Antigravity CLI      (`agy -p`),    signed in with your Google account
// Prompts go in through stdin or a file in a private temp folder, never on a shell line.
'use strict'

const { spawn, execFile } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

const IS_WIN = process.platform === 'win32'

// ---------- helpers ----------

/** Quote one argument for cmd.exe (only used for .cmd/.bat shims on Windows). */
function cmdQuote(a) {
  if (a === '') return '""'
  if (!/[\s"&|<>^%]/.test(a)) return a
  return '"' + a.replace(/"/g, '""') + '"'
}

/** Find a command on PATH (plus the usual install folders). Resolves to a full path or null. */
function which(cmd) {
  return new Promise((resolve) => {
    if (path.isAbsolute(cmd)) return resolve(fs.existsSync(cmd) ? cmd : null)
    const tool = IS_WIN ? 'where.exe' : 'which'
    execFile(tool, [cmd], { env: withExtraPath(process.env), windowsHide: true }, (err, out) => {
      if (err) return resolve(null)
      const lines = String(out).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      // Prefer real executables over extension-less npm shims on Windows.
      const pick = IS_WIN ? lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) ?? lines[0] : lines[0]
      resolve(pick ?? null)
    })
  })
}

/** Apps started from the Start menu may miss folders the installers add for terminals. */
function withExtraPath(env) {
  const home = os.homedir()
  const extra = IS_WIN
    ? [
        path.join(home, '.local', 'bin'),
        path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'npm'),
        path.join(process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'agy', 'bin'),
        path.join(process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'Programs', 'antigravity', 'bin'),
      ]
    : [path.join(home, '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin']
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  return { ...env, [key]: [env[key] ?? '', ...extra].join(path.delimiter) }
}

/** spawn() that works for .exe, .cmd shims and Unix binaries. */
function run(exe, args, { cwd, stdin, signal }) {
  const useShell = IS_WIN && /\.(cmd|bat)$/i.test(exe)
  const child = useShell
    ? spawn([cmdQuote(exe), ...args.map(cmdQuote)].join(' '), { cwd, shell: true, windowsHide: true, env: withExtraPath(process.env) })
    : spawn(exe, args, { cwd, windowsHide: true, env: withExtraPath(process.env) })
  if (stdin != null) {
    child.stdin.on('error', () => {})
    child.stdin.end(stdin)
  } else child.stdin.end()
  const kill = () => {
    if (child.exitCode != null) return
    if (IS_WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
    else child.kill('SIGTERM')
  }
  signal?.addEventListener('abort', kill, { once: true })
  return child
}

function tempJobDir(prefix) {
  const dir = path.join(os.tmpdir(), 'studydesk', `${prefix}-${crypto.randomUUID()}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function cleanup(dir) {
  fs.rm(dir, { recursive: true, force: true }, () => {})
}

/** Map CLI failure text onto the app's error codes (see src/platform/errors.ts). */
function classify(text, fallback) {
  const t = String(text || '').toLowerCase()
  if (/usage limit|limit reached|out of (credits|usage)|quota/.test(t)) return { code: 'rate_limited', reason: 'usage_limit' }
  if (/rate.?limit|429|overloaded|too many requests/.test(t)) return { code: 'rate_limited' }
  if (/not logged in|log ?in|login|sign ?in|authenticat|unauthori[sz]ed|401|oauth|credentials/.test(t)) return { code: 'session_expired' }
  if (/prompt is too long|too large|context length/.test(t)) return { code: 'prompt_too_large' }
  return { code: fallback }
}

// ---------- Claude (explanations, quizzes, everything text) ----------

const TIER_MODEL = { quick: 'haiku', default: 'sonnet', complex: 'opus' }

function turnsToPrompt(input) {
  if (typeof input === 'string') return input
  // A whole chat in one prompt: the CLI is called fresh each time.
  const lines = ['This is our conversation so far. Answer the LAST user message.', '']
  for (const t of input) lines.push(`### ${t.role === 'user' ? 'User' : 'Assistant'}\n${t.content}\n`)
  return lines.join('\n')
}

/**
 * Ask Claude through `claude -p`. Streams text through onText(fullTextSoFar).
 * opts: { tier, images: [{name, bytes(Uint8Array)}], json, signal, onText, settings }
 */
async function askClaude(input, opts) {
  const s = opts.settings.claude
  const exe = await which(s.command)
  if (!exe) throw { code: 'not_installed', message: `Couldn't find "${s.command}". Install Claude Code and sign in, or set its path in AI settings.` }

  const dir = tempJobDir('claude')
  try {
    let prompt = turnsToPrompt(input)
    const imagePaths = []
    for (const [i, img] of (opts.images ?? []).entries()) {
      const p = path.join(dir, `page-${i + 1}${img.ext || '.png'}`)
      fs.writeFileSync(p, Buffer.from(img.bytes))
      imagePaths.push(p)
    }
    if (imagePaths.length) {
      prompt =
        `Before answering, use the Read tool to look at ${imagePaths.length === 1 ? 'this image' : 'these images'} ` +
        `(renders of the lecture page the request is about):\n${imagePaths.map((p) => `- ${p}`).join('\n')}\n\n` +
        `Do not mention file names or tools in your answer.\n\n` +
        prompt
    }
    if (opts.json) {
      prompt += '\n\nReply with ONLY the JSON value. No prose before or after it, no code fence.'
    }

    const args = [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model', s.models[opts.tier ?? 'default'] ?? TIER_MODEL[opts.tier ?? 'default'],
      // The tutor may only read the page images we wrote; nothing else.
      '--allowedTools', 'Read',
      '--disallowedTools', 'Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task',
      '--add-dir', dir,
      '--strict-mcp-config',
      ...s.extraArgs,
    ]

    return await new Promise((resolve, reject) => {
      const child = run(exe, args, { cwd: dir, stdin: prompt, signal: opts.signal })
      let buf = ''
      let text = ''
      let finalText = null
      let resultErr = null
      let stderr = ''
      let truncated = false

      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        buf += chunk
        let nl
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim()
          buf = buf.slice(nl + 1)
          if (!line) continue
          let ev
          try {
            ev = JSON.parse(line)
          } catch {
            continue
          }
          if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') {
            text += ev.event.delta.text
            opts.onText?.(text)
          } else if (ev.type === 'stream_event' && ev.event?.type === 'message_delta' && ev.event.delta?.stop_reason === 'max_tokens') {
            truncated = true
          } else if (ev.type === 'assistant' && !text) {
            // No partial messages (older CLI): take whole text blocks as they come.
            const t = (ev.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('')
            if (t) opts.onText?.(t)
          } else if (ev.type === 'result') {
            if (ev.is_error || (ev.subtype && ev.subtype !== 'success')) resultErr = String(ev.result ?? ev.subtype ?? 'error')
            else finalText = typeof ev.result === 'string' ? ev.result : text
          }
        }
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (d) => (stderr += d))
      child.on('error', (e) => reject({ code: 'not_installed', message: e.message }))
      child.on('close', (code) => {
        if (opts.signal?.aborted) return reject({ code: 'cancelled', message: 'cancelled', text })
        if (resultErr || (code !== 0 && finalText == null)) {
          const msg = resultErr ?? (stderr.trim() || `claude exited with code ${code}`)
          const c = classify(msg, 'upstream_error')
          return reject({ ...c, message: msg.slice(0, 500), text })
        }
        const out = (finalText ?? text).trim()
        if (!out) return reject({ code: 'empty_completion', message: 'empty answer' })
        resolve({ text: out, truncated })
      })
    })
  } finally {
    cleanup(dir)
  }
}

// ---------- Gemini via Antigravity CLI (pictures & animations, written as code) ----------

const VISUAL_BRIEF = `You are the visual designer for a study app. Make ONE self-contained HTML document
that TEACHES the concept below with an animated, interactive visual.

Hard rules:
- Everything inline: <style>, <script>, inline <svg>/<canvas>. NO external URLs, fonts, images, CDNs or fetch calls (they are blocked).
- Dark background #060913, text #eaf0ff, accent cyan #3ee0ff, warning coral #ff7b67, font: system-ui.
- Fill the window (100vw x 100vh), responsive, no scrollbars at 900x560.
- Animate the idea step by step (3-8 steps). Show the current step's caption at the bottom.
- Controls: Play/Pause, Back, Next, Restart. Keyboard: Space = play/pause, arrows = step.
- Respect prefers-reduced-motion (start paused).
- Text in the visual must match the explanation's terms and language (Hebrew text must be dir="rtl").
- Keep it under 60 KB. Accuracy matters more than decoration.

Output: reply with ONLY the complete HTML document inside one \`\`\`html code block. Nothing else.`

function extractHtml(out) {
  const fence = /```html\s*([\s\S]*?)```/i.exec(out)
  if (fence) return fence[1].trim()
  const start = out.search(/<!doctype html|<html[\s>]/i)
  if (start >= 0) {
    const end = out.toLowerCase().lastIndexOf('</html>')
    return out.slice(start, end > start ? end + 7 : undefined).trim()
  }
  return null
}

/**
 * Ask Gemini (through Antigravity CLI) for an animated HTML visual.
 * req: { title, explanation, extra }   opts: { signal, onProgress, settings }
 */
async function makeVisual(req, opts) {
  const s = opts.settings.gemini
  const exe = await which(s.command)
  if (!exe) throw { code: 'not_installed', message: `Couldn't find "${s.command}". Install the Antigravity CLI and run "agy login", or set its path in AI settings.` }

  const dir = tempJobDir('visual')
  try {
    const brief = [
      VISUAL_BRIEF,
      '',
      `## Topic\n${req.title || 'Concept'}`,
      '',
      `## The explanation the student is reading (by Claude)\n${req.explanation}`,
      req.extra ? `\n## Student's request\n${req.extra}` : '',
    ].join('\n')
    const briefPath = path.join(dir, 'request.md')
    fs.writeFileSync(briefPath, brief, 'utf8')

    // A short prompt on the command line; the long brief stays in a file.
    const short = `Read the file request.md in the current folder and follow it exactly. Reply with only the HTML code block.`
    const args = s.args.map((a) => a.replace('{prompt}', short).replace('{file}', briefPath))
    const stdin = s.promptVia === 'stdin' ? brief : null

    const out = await new Promise((resolve, reject) => {
      const child = run(exe, args, { cwd: dir, stdin, signal: opts.signal })
      let stdout = ''
      let stderr = ''
      const started = Date.now()
      const tick = setInterval(() => opts.onProgress?.({ seconds: Math.round((Date.now() - started) / 1000), bytes: stdout.length }), 1000)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (d) => (stdout += d))
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (d) => (stderr += d))
      child.on('error', (e) => {
        clearInterval(tick)
        reject({ code: 'not_installed', message: e.message })
      })
      child.on('close', (code) => {
        clearInterval(tick)
        if (opts.signal?.aborted) return reject({ code: 'cancelled', message: 'cancelled' })
        if (code !== 0 && !extractHtml(stdout)) {
          const msg = stderr.trim() || stdout.trim() || `${s.command} exited with code ${code}`
          return reject({ ...classify(msg, 'upstream_error'), message: msg.slice(-600) })
        }
        resolve(stdout)
      })
    })

    // Some agents save a file instead of printing it.
    let html = extractHtml(out)
    if (!html) {
      const saved = fs.readdirSync(dir).find((f) => f.toLowerCase().endsWith('.html'))
      if (saved) html = fs.readFileSync(path.join(dir, saved), 'utf8')
    }
    if (!html) throw { code: 'invalid_output', message: 'Gemini did not send back an HTML visual. Try again.' }
    return { html }
  } finally {
    cleanup(dir)
  }
}

// ---------- status checks for the AI settings panel ----------

async function versionOf(command) {
  const exe = await which(command)
  if (!exe) return { found: false }
  return new Promise((resolve) => {
    const child = run(exe, ['--version'], { cwd: os.tmpdir(), stdin: null })
    let out = ''
    const t = setTimeout(() => child.kill(), 15000)
    child.stdout.on('data', (d) => (out += d))
    child.on('error', () => resolve({ found: false }))
    child.on('close', () => {
      clearTimeout(t)
      resolve({ found: true, path: exe, version: out.trim().split(/\r?\n/)[0] || '' })
    })
  })
}

module.exports = { askClaude, makeVisual, versionOf, extractHtml, classify, which, turnsToPrompt }
