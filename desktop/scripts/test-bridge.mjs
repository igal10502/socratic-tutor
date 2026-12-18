// Checks electron/ai.cjs against fake `claude` and `agy` programs (no network, no accounts).
// Run: npm run test:bridge
import assert from 'node:assert/strict'
import fs from 'node:fs'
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
let input = ''
process.stdin.on('data', d => input += d)
process.stdin.on('end', () => {
  const args = process.argv.slice(2)
  if (args.includes('--version')) { console.log('9.9.9 (Claude Code)'); return }
  if (input.includes('FAIL_LOGIN')) { console.log(JSON.stringify({type:'result',subtype:'error',is_error:true,result:'Not logged in · Please run /login'})); process.exit(1) }
  const model = args[args.indexOf('--model') + 1]
  const imgs = (input.match(/page-\\d\\.png/g) || []).length
  const answer = input.includes('ONLY the JSON') ? '\`\`\`json\\n{"ok":true,"model":"' + model + '"}\\n\`\`\`' : 'Hello from ' + model + ' with ' + imgs + ' image(s).'
  for (const part of answer.match(/.{1,6}/gs)) console.log(JSON.stringify({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:part}}}))
  console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:answer}))
})`)

const agy = fake('agy', `
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('agy 1.5.21'); process.exit(0) }
const fs = await import('node:fs')
const brief = fs.readFileSync('request.md', 'utf8')
if (!brief.includes('Round robin')) { console.error('no brief'); process.exit(2) }
console.log('Sure! Here it is:\\n\`\`\`html\\n<!doctype html><html><head></head><body><svg></svg><script>/*anim*/</script></body></html>\\n\`\`\`')`)

const settings = {
  claude: { command: claude, models: { quick: 'haiku', default: 'sonnet', complex: 'opus' }, extraArgs: [] },
  gemini: { command: agy, args: ['-p', '{prompt}'], promptVia: 'arg' },
}

// 1. streaming text + model tier + images
const seen = []
const r = await ai.askClaude('Explain round robin.', {
  settings, tier: 'complex', images: [{ bytes: new Uint8Array([1, 2, 3]), ext: '.png' }], onText: (t) => seen.push(t),
})
assert.equal(r.text, 'Hello from opus with 1 image(s).')
assert.ok(seen.length > 2 && seen.at(-1) === r.text, 'streams growing text')
console.log('ok  claude streams, picks the model, passes page images')

// 2. chat turns
const r2 = await ai.askClaude([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }, { role: 'user', content: 'again' }], { settings })
assert.match(r2.text, /sonnet/)
console.log('ok  chat turns default to sonnet')

// 3. JSON mode
const r3 = await ai.askClaude('give json', { settings, json: true })
assert.match(r3.text, /"ok":true/)
console.log('ok  JSON mode')

// 4. login error is mapped
await assert.rejects(ai.askClaude('FAIL_LOGIN', { settings }), (e) => e.code === 'session_expired')
console.log('ok  "not logged in" -> session_expired')

// 5. missing CLI
await assert.rejects(ai.askClaude('x', { settings: { ...settings, claude: { ...settings.claude, command: 'definitely-not-here-xyz' } } }), (e) => e.code === 'not_installed')
console.log('ok  missing CLI -> not_installed')

// 6. cancel
const ctl = new AbortController()
const p = ai.askClaude('slow', { settings, signal: ctl.signal })
ctl.abort()
await p.then(() => console.log('ok  cancel (finished before abort)'), (e) => { assert.equal(e.code, 'cancelled'); console.log('ok  cancel') })

// 7. Gemini visual
const v = await ai.makeVisual({ title: 'Round robin', explanation: 'Round robin gives each process a time slice.' }, { settings })
assert.match(v.html, /^<!doctype html>/)
assert.match(v.html, /<\/html>$/)
console.log('ok  Gemini visual: brief in a file, HTML extracted from the reply')

// 8. status
const st = await ai.versionOf(claude)
assert.equal(st.found, true)
assert.match(st.version, /9\.9\.9/)
console.log('ok  status check')

fs.rmSync(bin, { recursive: true, force: true })
console.log('\nAll bridge checks passed.')
