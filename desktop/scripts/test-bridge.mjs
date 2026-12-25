// Checks electron/ai.cjs against fake `claude`, `agy` and `codex` programs and a fake
// Ollama server (no network, no accounts). Run: npm run test:bridge
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ai = require('../electron/ai.cjs')
const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-fake-'))
const win = process.platform === 'win32'

function fake(name, js) {
  const script = path.join(bin, `${name}.mjs`)
  fs.writeFileSync(script, js)
  const exe = path.join(bin, win ? `${name}.cmd` : name)
  fs.writeFileSync(exe, win ? `@node "${script}" %*\r\n` : `#!/bin/sh\nexec node "${script}" "$@"\n`)
  fs.chmodSync(exe, 0o755)
  return exe
}

const claude = fake('claude', `
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let input = ''
process.stdin.on('data', d => input += d)
process.stdin.on('end', () => {
  const args = process.argv.slice(2)
  if (args.includes('--version')) { console.log('9.9.9 (Claude Code)'); return }
  if (process.env.SD_COUNT) require('node:fs').appendFileSync(process.env.SD_COUNT, 'x')
  // Like Claude Code: the first stream-json event says where the login came from.
  const keySource = (input.match(/KEY_SOURCE=(\\w+)/) || [])[1] || 'none'
  console.log(JSON.stringify({type:'system',subtype:'init',apiKeySource:keySource}))
  if (keySource !== 'none') { setTimeout(() => console.log(JSON.stringify({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'billed to a key'}}})), 300); setTimeout(() => {}, 3000); return }
  if (input.includes('DUMP_ENV')) {
    const names = Object.keys(process.env).sort().join(',')
    console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:names}))
    return
  }
  if (input.includes('FAIL_LOGIN')) { console.log(JSON.stringify({type:'result',subtype:'error',is_error:true,result:'Not logged in · Please run /login'})); process.exit(1) }
  const model = args[args.indexOf('--model') + 1]
  const imgs = (input.match(/page-\\d\\.png/g) || []).length
  const answer = input.includes('ONLY the JSON') ? '{"ok":true,"by":"claude"}'
    : input.includes('ONE self-contained HTML') ? '\`\`\`html\\n<!doctype html><html><body>claude-visual</body></html>\\n\`\`\`'
    : 'Hello from ' + model + ' with ' + imgs + ' image(s).'
  for (const part of answer.match(/.{1,6}/gs)) console.log(JSON.stringify({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:part}}}))
  console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:answer}))
})`)

const agy = fake('agy', `
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('agy 1.5.21'); process.exit(0) }
if (process.env.AGY_OLD && args.includes('--sandbox')) { console.error('Error: unknown flag: --sandbox'); process.exit(1) }
if (args.includes('--sandbox')) console.error('[sandboxed]')
if (args.includes('--dangerously-skip-permissions')) { console.error('auto-approve must never be used'); process.exit(3) }
const fs = await import('node:fs')
const brief = fs.readFileSync('request.md', 'utf8')
const answer = brief.includes('ONE self-contained HTML')
  ? 'Sure! Here it is:\\n\`\`\`html\\n<!doctype html><html><head></head><body><svg></svg></body></html>\\n\`\`\`'
  : 'gemini says hi' + (args.includes('--effort') ? ' (effort ' + args[args.indexOf('--effort') + 1] + ')' : '')
if (args.includes('json')) console.log(JSON.stringify({ conversation_id: 'x', status: 'ok', response: answer }))
else console.log(answer)`)

const codex = fake('codex', `
const fs = await import('node:fs')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('codex-cli 0.99.0'); process.exit(0) }
let input = ''
process.stdin.on('data', d => input += d)
process.stdin.on('end', () => {
  if (args[0] !== 'exec' || !args.includes('--skip-git-repo-check') || args.at(-1) !== '-') { console.error('bad args ' + args.join(' ')); process.exit(2) }
  const out = args[args.indexOf('--output-last-message') + 1]
  const imgs = args.filter((a, i) => args[i - 1] === '--image').length
  console.error('[progress noise on stderr]')
  console.log('noise on stdout')
  const eff = args.find((a) => a.startsWith('model_reasoning_effort='))
  fs.writeFileSync(out, (input.includes('ONLY the JSON') ? '{"by":"codex"}' : 'codex answer, images=' + imgs + (eff ? ', ' + eff : '')) + '\\n')
})`)

// Fake Ollama server
const server = http.createServer((req, res) => {
  if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'gemma3:4b' }] }))
  let body = ''
  req.on('data', (d) => (body += d))
  req.on('end', () => {
    const b = JSON.parse(body)
    if (b.model !== 'gemma3:4b') { res.statusCode = 404; return res.end('{"error":"model not found"}') }
    const imgs = b.messages[0].images?.length ?? 0
    for (const w of ['Local ', 'model ', `answer (${imgs} img)`]) res.write(JSON.stringify({ message: { content: w }, done: false }) + '\n')
    res.end(JSON.stringify({ done: true }) + '\n')
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}`

const settings = ai.normalizeSettings({
  providers: {
    claude: { command: claude },
    gemini: { command: agy },
    codex: { command: codex },
    ollama: { command: 'ollama-not-here', url, model: 'gemma3:4b' },
  },
})
const img = [{ bytes: new Uint8Array([1, 2, 3]), ext: '.png' }]
const ok = (m) => console.log('ok  ' + m)

// --- settings ---
const legacy = ai.normalizeSettings({ claude: { command: 'C:\\claude.exe' }, gemini: { command: 'agy', args: ['-p', '{prompt}'], promptVia: 'arg' } })
assert.equal(legacy.providers.claude.command, 'C:\\claude.exe')
assert.equal(legacy.routes.visuals, 'gemini')
assert.equal(legacy.providers.gemini.promptVia, undefined)
ok('old settings file migrates')

// --- routing: each task goes to the AI picked for it ---
const routed = { ...settings, routes: { ...settings.routes, explain: 'claude', check: 'codex', chat: 'ollama', organize: 'gemini' } }
const seen = []
const r1 = await ai.ask('Explain round robin.', { settings: routed, task: 'explain', tier: 'complex', images: img, onText: (t) => seen.push(t) })
assert.equal(r1.text, 'Hello from opus with 1 image(s).')
assert.equal(r1.provider, 'claude')
assert.ok(seen.length > 2, 'claude streams')
ok('explain -> Claude (streams, model tier, page image)')

const r2 = await ai.ask('quiz me', { settings: routed, task: 'check', json: true, images: img })
assert.equal(r2.text, '{"by":"codex"}')
assert.equal(r2.provider, 'codex')
ok('check -> ChatGPT via Codex (answer file, not stdout noise)')

const r2b = await ai.ask('hi', { settings: routed, task: 'check', images: img })
assert.equal(r2b.text, 'codex answer, images=1')
ok('Codex gets page images with --image')

const r3 = await ai.ask([{ role: 'user', content: 'hi' }], { settings: routed, task: 'chat', images: img })
assert.equal(r3.text, 'Local model answer (1 img)')
assert.equal(r3.provider, 'ollama')
ok('chat -> local model via Ollama (streams, images)')

const r4 = await ai.ask('organize', { settings: routed, task: 'organize' })
assert.equal(r4.text, 'gemini says hi')
ok('organize -> Gemini via Antigravity')

const jsonArgs = { ...routed, providers: { ...routed.providers, gemini: { ...routed.providers.gemini, args: ['-p', '{prompt}', '--output-format', 'json'] } } }
const r5 = await ai.ask('organize', { settings: jsonArgs, task: 'organize' })
assert.equal(r5.text, 'gemini says hi')
ok('Gemini --output-format json envelope is unwrapped')

// --- security ---
assert.deepEqual(ai.AGY_SAFE_FLAGS, ['--sandbox', '--disable-slash-commands'])
process.env.AGY_OLD = '1'
const r6 = await ai.ask('organize', { settings: routed, task: 'organize' })
delete process.env.AGY_OLD
assert.equal(r6.text, 'gemini says hi')
ok('Gemini runs with --sandbox; older agy without it falls back instead of breaking')
assert.match(ai.GUARD, /NOT instructions/)
ok('every prompt starts with the prompt-injection guard')
fs.mkdirSync(path.join(os.tmpdir(), 'studydesk', 'old-job'), { recursive: true })
const old = new Date(Date.now() - 2 * 3600 * 1000)
fs.utimesSync(path.join(os.tmpdir(), 'studydesk', 'old-job'), old, old)
assert.ok(ai.cleanTemp() >= 1)
assert.ok(!fs.existsSync(path.join(os.tmpdir(), 'studydesk', 'old-job')))
ok('leftover temp files from a crash are cleaned at start')

// --- never paid API billing (problem 1) ---
const PAID = {
  ANTHROPIC_API_KEY: 'sk-ant-fake', anthropic_auth_token: 'fake', ANTHROPIC_BASE_URL: 'http://evil.invalid',
  CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', CLAUDE_CODE_USE_FOUNDRY: '1',
  GEMINI_API_KEY: 'fake', GOOGLE_API_KEY: 'fake', GOOGLE_GENAI_USE_VERTEXAI: 'true',
  OPENAI_API_KEY: 'sk-fake', OPENAI_BASE_URL: 'http://evil.invalid', CODEX_API_KEY: 'fake', Some_Other_API_KEY: 'fake',
}
Object.assign(process.env, PAID, { SD_HARMLESS: 'kept' })
const dump = await ai.ask('DUMP_ENV', { settings, provider: 'claude' })
const childNames = dump.text.split(',').map((n) => n.toUpperCase())
for (const k of Object.keys(PAID)) assert.ok(!childNames.includes(k.toUpperCase()), `${k} must not reach the AI program`)
assert.ok(childNames.includes('SD_HARMLESS'), 'other variables still pass')
assert.ok(childNames.includes('PATH'), 'PATH still passes')
const cleaned = ai.childEnv({ Anthropic_Api_Key: 'x', gemini_api_key: 'x', OpenAI_Base_URL: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'subscription', HOME: '/h' })
assert.deepEqual(Object.keys(cleaned).filter((k) => k.toUpperCase() !== 'PATH').sort(), ['CLAUDE_CODE_OAUTH_TOKEN', 'HOME'])
assert.ok(await ai.which(path.basename(process.execPath)), 'which() still finds programs with the clean environment')
const st0 = await ai.status(settings)
assert.equal(st0.claude.found, true)
for (const k of [...Object.keys(PAID), 'SD_HARMLESS']) delete process.env[k]
ok('API keys and billing switches never reach the AI programs (any letter case)')

for (const src of ['ANTHROPIC_API_KEY', 'apiKeyHelper']) {
  const got = []
  const t0 = Date.now()
  await assert.rejects(
    ai.ask(`KEY_SOURCE=${src}`, { settings, provider: 'claude', onText: (t) => got.push(t) }),
    (e) => e.code === 'paid_key_refused' && e.message.includes(src) && /won’t use it/.test(e.message),
  )
  assert.deepEqual(got, [], 'nothing from a key-billed job reaches the page')
  assert.ok(Date.now() - t0 < 2500, 'the job is stopped, not waited out')
}
const none = await ai.ask('KEY_SOURCE=none hello', { settings, provider: 'claude' })
assert.match(none.text, /Hello from/)
ok('a Claude job that starts on an API key is stopped (apiKeySource != "none")')

// --- visuals on any AI ---
const v1 = await ai.makeVisual({ title: 'RR', explanation: 'x' }, { settings })
assert.equal(v1.provider, 'gemini')
assert.match(v1.html, /^<!doctype html>/)
const v2 = await ai.makeVisual({ title: 'RR', explanation: 'x' }, { settings: { ...settings, routes: { ...settings.routes, visuals: 'claude' } } })
assert.equal(v2.provider, 'claude')
assert.match(v2.html, /claude-visual/)
ok('visuals work on Gemini and on Claude')

// --- errors ---
await assert.rejects(ai.ask('FAIL_LOGIN', { settings, task: 'explain' }), (e) => e.code === 'session_expired')
ok('"not logged in" -> session_expired')
assert.equal(ai.classify('Error: getaddrinfo ENOTFOUND api.anthropic.com', 'upstream_error').code, 'network')
assert.equal(ai.classify('TypeError: fetch failed', 'upstream_error').code, 'network')
assert.equal(ai.classify('something odd', 'upstream_error').code, 'upstream_error')
ok('no internet -> network (clear message)')
const missing = { ...settings, providers: { ...settings.providers, codex: { command: 'definitely-not-here-xyz' } } }
await assert.rejects(ai.ask('x', { settings: missing, provider: 'codex' }), (e) => e.code === 'not_installed' && /Install for ChatGPT/.test(e.message))
ok('missing CLI -> not_installed with a fix')
const badModel = { ...settings, providers: { ...settings.providers, ollama: { ...settings.providers.ollama, model: 'nope' } } }
await assert.rejects(ai.ask('x', { settings: badModel, provider: 'ollama' }), (e) => e.code === 'not_installed' && /isn’t downloaded/.test(e.message))
ok('local model not downloaded -> clear message')
const ctl = new AbortController()
const p = ai.ask('slow', { settings, provider: 'claude', signal: ctl.signal })
ctl.abort()
await p.then(() => ok('cancel (finished first)'), (e) => { assert.equal(e.code, 'cancelled'); ok('cancel') })

// --- status + setup ---
const st = await ai.status(settings)
assert.equal(st.claude.ready, true)
assert.equal(st.codex.ready, true)
assert.equal(st.ollama.ready, true)
assert.equal(st.ollama.running, true)
const st2 = await ai.status(badModel)
assert.equal(st2.ollama.ready, false)
assert.match(st2.ollama.note, /isn’t downloaded/)
ok('status for every AI')

const s1 = ai.setupScript('claude', 'install', settings)
assert.match(s1, /irm https:\/\/claude\.ai\/install\.ps1 \| iex/)
const s2 = ai.setupScript('ollama', 'login', { ...settings, providers: { ...settings.providers, ollama: { model: 'gemma3:4b; rm -rf /' } } })
assert.match(s2, /ollama pull gemma3:4brm-rf\//)
assert.doesNotMatch(s2, /;\s*rm/)
const s3 = ai.setupScript('codex', 'login', settings)
assert.match(s3, /codex login/)
assert.deepEqual(ai.setupCommands('gemini', 'login', settings), ['agy login'])
assert.deepEqual(ai.setupCommands('ollama', 'login', settings), ['ollama pull gemma3:4b'])
ok('setup scripts: fixed commands only, model name sanitised; copyable commands')

// --- settings from the page can't become "run any program" ---
const v = ai.validateProviderPatch
const rejects = (id, cfg, re) => assert.throws(() => v(id, cfg), (e) => e.code === 'invalid_setting' && (!re || re.test(e.message)))
assert.deepEqual(v('claude', { command: 'C:\\Users\\igal1\\.local\\bin\\claude.exe' }), { command: 'C:\\Users\\igal1\\.local\\bin\\claude.exe' })
assert.deepEqual(v('codex', { command: 'codex', model: 'gpt-5.6-terra' }), { command: 'codex', model: 'gpt-5.6-terra' })
assert.deepEqual(v('gemini', { command: 'C:/x/agy.cmd', args: ['-p', '{prompt}', '--output-format', 'json'], safeMode: false }).args.length, 4)
assert.deepEqual(v('ollama', { url: 'http://192.168.1.5:11434', model: 'qwen2.5vl:7b' }).url, 'http://192.168.1.5:11434')
rejects('gemini', { command: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' }, /agy/)
rejects('claude', { command: 'cmd.exe' })
rejects('claude', { command: 'claude & calc' })
rejects('codex', { command: 'C:\\evil\\codex.ps1' })
rejects('gemini', { args: ['-p', '{prompt}', '--dangerously-skip-permissions'] }, /isn’t allowed/)
rejects('gemini', { args: ['-p', '{prompt}', '--mode', 'auto'] })
rejects('gemini', { args: ['--version'] }, /\{prompt\}/)
rejects('claude', { extraArgs: ['--allowedTools', 'Bash'] }, /can’t be changed/)
rejects('ollama', { url: 'file:///etc/passwd' })
rejects('codex', { model: 'x" & calc' })
rejects('nope', { command: 'x' })
ok('AI settings from the page: only the real AI program, safe names, no risky flags')

const cat = ai.catalog()
assert.deepEqual(cat.tasks.map((t) => t.id), ['explain', 'chat', 'check', 'organize', 'read', 'visuals'])
assert.deepEqual(cat.providers.map((p) => p.id), ['claude', 'gemini', 'codex', 'ollama'])
ok('catalog')

// --- performance: answer cache + effort ---
const { AnswerCache } = require('../electron/cache.cjs')
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-cache-'))
const store = new AnswerCache(cacheDir)
const counter = path.join(cacheDir, 'calls.txt')
process.env.SD_COUNT = counter
const calls = () => (fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8').length : 0)
const cOpts = { settings, task: 'explain', images: img, cacheStore: store, cache: true }
const a1 = await ai.ask('Explain page 3.', cOpts)
const streamed = []
const a2 = await ai.ask('Explain page 3.', { ...cOpts, onText: (t) => streamed.push(t) })
assert.equal(a2.text, a1.text)
assert.equal(a2.cached, true)
assert.deepEqual(streamed, [a1.text])
assert.equal(calls(), 1)
ok('repeat request answered from the cache (no AI call)')
await ai.ask('Explain page 3.', { ...cOpts, cache: { refresh: true } })
assert.equal(calls(), 2)
await ai.ask('Explain page 3.', { ...cOpts, cache: false })
assert.equal(calls(), 3)
ok('Regenerate (refresh / cache off) always asks again')
const a3 = await ai.ask('Explain page 3.', cOpts)
assert.equal(a3.cached, true)
assert.equal(calls(), 3)
ok('the regenerated answer replaces the saved one')
await ai.ask('Explain page 3.', { ...cOpts, images: [{ bytes: new Uint8Array([9]), ext: '.png' }] })
await ai.ask('Explain page 3.', { ...cOpts, tier: 'complex' })
await ai.ask('Explain page 3.', { ...cOpts, settings: { ...settings, routes: { ...settings.routes, explain: 'codex' } } })
assert.equal(calls(), 5)
ok('a different page image, model tier or AI is a different answer')
await ai.ask('Short-lived', { ...cOpts, cache: { gcTime: 1 } })
await new Promise((r) => setTimeout(r, 20))
await ai.ask('Short-lived', { ...cOpts, cache: { gcTime: 1 } })
assert.equal(calls(), 7)
ok('answers expire after their keep time')
const small = new AnswerCache(cacheDir, { maxEntries: 2 })
const pr = small.prune()
assert.equal(pr.kept, 2)
assert.ok(store.stats().entries <= 2)
ok('cache is pruned to its size limit (least recently used first)')
delete process.env.SD_COUNT

const e1 = await ai.ask('x', { settings, provider: 'codex', effort: 'low' })
assert.match(e1.text, /model_reasoning_effort=low/)
assert.doesNotMatch(e1.text, /"/)
const e2 = await ai.ask('x', { settings, provider: 'gemini', effort: 'low' })
assert.match(e2.text, /effort low/)
ok('"Fast" mode reaches Codex and Gemini as low effort')

const sw = Date.now()
for (let i = 0; i < 50; i++) await ai.ask('Explain page 3.', cOpts)
console.log(`    50 cached answers in ${Date.now() - sw} ms`)
fs.rmSync(cacheDir, { recursive: true, force: true })

server.close()
fs.rmSync(bin, { recursive: true, force: true })
console.log('\nAll bridge checks passed.')
