// StudyDesk platform check page (A-04). Verifies the runtime facts SPEC.md section 4
// marks [verify], one button per test. Results are shown as text and as a copyable
// JSON report; nothing here renders runtime data as markup.
import type { RawAssets, RawDb, RawSample, RawUser } from '../../app/src/platform/runtime.ts'
import { withTimeout } from '../../app/src/platform/timeout.ts'
import { makeTinyPdf } from '../../app/src/pdf/tinyPdf.ts'
import { openPdf, pageJpeg, pageText, workerUrl } from './pdf.ts'
import { errorInfo, formatReport, redactId, type Status, type TestResult } from './report.ts'

type Detail = Record<string, unknown>

interface CheckTest {
  id: string
  name: string
  usesClaude: boolean
  run(detail: Detail): Promise<'pass' | 'fail' | 'info'>
}

// ---------- runtime access (memoised; each use() at most once) ----------

const capCache = new Map<string, Promise<unknown>>()
function capability<T>(name: 'sample' | 'db' | 'assets' | 'user'): Promise<T | null> {
  if (!capCache.has(name)) {
    const rt = window.claude
    capCache.set(name, rt ? withTimeout(rt.use(name), `claude.use("${name}")`, 15_000) : Promise.resolve(null))
  }
  return capCache.get(name) as Promise<T | null>
}

async function need<T>(name: 'sample' | 'db' | 'assets' | 'user'): Promise<T> {
  const v = await capability<T>(name)
  if (!v) throw { code: 'null_capability', message: `claude.use("${name}") resolved null` }
  return v
}

async function uid(): Promise<string> {
  const user = await need<RawUser>('user')
  const id = await user.id()
  if (!id) throw { code: 'no_user_id', message: 'user.id() resolved null' }
  return id
}

const t0 = () => performance.now()
const since = (start: number) => Math.round(performance.now() - start)

/** Time one awaited step and record it in `detail.steps`. */
async function step<T>(detail: Detail, name: string, fn: () => Promise<T>): Promise<T> {
  const steps = (detail.steps ??= []) as Array<Record<string, unknown>>
  const start = t0()
  try {
    const v = await fn()
    steps.push({ step: name, ok: true, ms: since(start) })
    return v
  } catch (e) {
    steps.push({ step: name, ok: false, ms: since(start), error: errorInfo(e) })
    throw e
  }
}

const TEST_PDF = () =>
  makeTinyPdf({
    pages: [
      { lines: ['Hello StudyDesk', 'Platform check page 1'], fontSize: 24 },
      { lines: ['Second page'], fontSize: 14 },
    ],
    outline: [
      { title: 'Intro', page: 1 },
      { title: 'More', page: 2 },
    ],
  })

function canvasBlob(type: 'image/png' | 'image/jpeg'): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = 320
  c.height = 160
  const g = c.getContext('2d')!
  g.fillStyle = '#1d4ed8'
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#ffffff'
  g.font = 'bold 96px sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('42', c.width / 2, c.height / 2)
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob returned null'))), type, 0.85),
  )
}

// ---------- the tests ----------

const TESTS: CheckTest[] = [
  {
    id: 'use',
    name: 'claude.use() for sample, db, assets, user',
    usesClaude: false,
    async run(d) {
      d.hasWindowClaude = typeof window.claude?.use === 'function'
      const caps = ['sample', 'db', 'assets', 'user'] as const
      const out: Record<string, unknown> = {}
      for (const c of caps) {
        const start = t0()
        try {
          const v = await capability<unknown>(c)
          out[c] = { resolved: v === null ? 'null' : typeof v, ms: since(start) }
        } catch (e) {
          out[c] = { error: errorInfo(e), ms: since(start) }
        }
      }
      d.capabilities = out
      const user = await capability<RawUser>('user')
      if (user) {
        d.userId = redactId(await user.id())
        d.isOwner = await user.isOwner()
        d.canEdit = await user.canEdit()
        d.canDataWrite = await user.can('data.write')
        d.canAssetsWrite = await user.can('assets.write')
      }
      return caps.every((c) => (out[c] as { resolved?: string }).resolved === 'function' || (out[c] as { resolved?: string }).resolved === 'object')
        ? 'pass'
        : 'fail'
    },
  },
  {
    id: 'limits',
    name: 'sample.limits()',
    usesClaude: false,
    async run(d) {
      const sample = await need<RawSample>('sample')
      const limits = await step(d, 'limits', () => sample.limits())
      d.limits = limits
      d.imagesAvailable = !!limits.images
      return limits.images ? 'pass' : 'info'
    },
  },
  {
    id: 'sample-text',
    name: 'Tiny text sample (quick tier)',
    usesClaude: true,
    async run(d) {
      const sample = await need<RawSample>('sample')
      const start = t0()
      let firstText: number | null = null
      let onTextCalls = 0
      let lastText = ''
      const r = await sample('Reply with exactly the word pong and nothing else.', {
        modelTier: 'quick',
        cache: false,
        onText: ({ text }) => {
          firstText ??= since(start)
          onTextCalls++
          lastText = text
        },
      })
      d.totalMs = since(start)
      d.firstTextMs = firstText
      d.onTextCalls = onTextCalls
      d.lastOnTextEqualsResult = lastText === r.text
      d.text = r.text.slice(0, 200)
      d.truncated = r.truncated
      d.modelTierApplied = r.modelTierApplied
      return /pong/i.test(r.text) ? 'pass' : 'fail'
    },
  },
  {
    id: 'sample-image',
    name: 'Sample with a generated PNG (sample.json)',
    usesClaude: true,
    async run(d) {
      const sample = await need<RawSample>('sample')
      const limits = await sample.limits()
      d.limitsImages = limits.images ?? null
      if (!limits.images) {
        d.note = 'limits() reports no images: is {"sample": {"images": true}} declared?'
        return 'fail'
      }
      const png = await canvasBlob('image/png')
      d.pngBytes = png.size
      const start = t0()
      const v = await sample.json<{ number?: unknown; colour?: unknown }>(
        'The attached image shows a two-digit number on a coloured background. ' +
          'Reply with only this JSON: {"number": <the number as an integer>, "colour": "<background colour, one word>"}',
        { images: [png], modelTier: 'quick', cache: false },
      )
      d.ms = since(start)
      d.reply = v
      return Number(v?.number) === 42 ? 'pass' : 'fail'
    },
  },
  {
    id: 'db-flat',
    name: 'db write → read → query → update → delete',
    usesClaude: false,
    async run(d) {
      const db = await need<RawDb>('db')
      const id = await uid()
      const col = db.collection(`data/users/${id}`)
      const key = `check_${Date.now()}`
      d.path = `data/users/<uid>/${key}`
      const ref = col.doc(key)
      const T = <X>(p: Promise<X>) => withTimeout(p, 'db call')
      await step(d, 'set', () => T(ref.set({ _kind: 'check', n: 1, text: 'hello <b>' })))
      const s1 = await step(d, 'get', () => T(ref.get()))
      d.readBack = s1.data()
      d.readMetadata = s1.metadata
      const q = await step(d, 'where _kind == check', () => T(col.where('_kind', '==', 'check').get()))
      d.queryFound = q.docs.some((x) => x.id === key)
      d.querySize = q.size
      await step(d, 'update', () => T(ref.update({ n: 2 })))
      const s2 = await step(d, 'get after update', () => T(ref.get()))
      d.afterUpdate = s2.data()
      await step(d, 'delete', () => T(ref.delete()))
      const s3 = await step(d, 'get after delete', () => T(ref.get()))
      d.existsAfterDelete = s3.exists
      const ok = s1.exists && s1.data()?.text === 'hello <b>' && d.queryFound && s2.data()?.n === 2 && !s3.exists
      return ok ? 'pass' : 'fail'
    },
  },
  {
    id: 'db-nested',
    name: 'db nested collection under data/users/<uid>',
    usesClaude: false,
    async run(d) {
      const db = await need<RawDb>('db')
      const id = await uid()
      const T = <X>(p: Promise<X>) => withTimeout(p, 'db call')
      const parent = db.doc(`data/users/${id}/check_parent_${Date.now()}`)
      const child = parent.collection('items').doc('one')
      d.path = 'data/users/<uid>/check_parent_<ts>/items/one'
      await step(d, 'set child (parent absent)', () => T(child.set({ v: 1 })))
      const s = await step(d, 'get child', () => T(child.get()))
      d.childExists = s.exists
      const list = await step(d, 'list items', () => T(parent.collection('items').get()))
      d.itemsSize = list.size
      await step(d, 'delete child', () => T(child.delete()))
      await step(d, 'delete parent (no-op)', () => T(parent.delete()))
      return s.exists && list.size === 1 ? 'pass' : 'fail'
    },
  },
  {
    id: 'db-live',
    name: 'db onSnapshot sees a write',
    usesClaude: false,
    async run(d) {
      const db = await need<RawDb>('db')
      const id = await uid()
      const ref = db.collection(`data/users/${id}`).doc(`check_live_${Date.now()}`)
      const seen: Array<Record<string, unknown>> = []
      const start = t0()
      let unsub = () => {}
      const gotWrite = new Promise<void>((resolve, reject) => {
        unsub = ref.onSnapshot(
          (s) => {
            seen.push({ ms: since(start), exists: s.exists, v: s.data()?.v, ...s.metadata })
            if (s.exists && s.data()?.v === 1 && !s.metadata.hasPendingWrites) resolve()
          },
          (e) => reject(e),
        )
      })
      try {
        await step(d, 'set', () => withTimeout(ref.set({ v: 1 }), 'set'))
        await step(d, 'snapshot with v=1, confirmed', () => withTimeout(gotWrite, 'onSnapshot'))
      } finally {
        unsub()
        d.snapshots = seen
        await ref.delete().catch(() => undefined)
      }
      return 'pass'
    },
  },
  {
    id: 'assets',
    name: 'assets.upload(tiny PDF) → fetch(url) → pdf.js → delete',
    usesClaude: false,
    async run(d) {
      const assets = await need<RawAssets>('assets')
      const bytes = TEST_PDF()
      d.pdfBytes = bytes.length
      const blob = new Blob([bytes.slice().buffer], { type: 'application/pdf' })
      const up = await step(d, 'upload', () => assets.upload(blob))
      d.upload = { idLength: up.id.length, url: up.url.replace(up.id, '<id>'), sizeBytes: up.sizeBytes, contentType: up.contentType }
      try {
        const fetchInfo = async (url: string) => {
          const res = await withTimeout(fetch(url), 'fetch')
          const buf = new Uint8Array(await res.arrayBuffer())
          return { status: res.status, contentType: res.headers.get('content-type'), bytes: buf.length, same: buf.length === bytes.length && buf.every((b, i) => b === bytes[i]), buf }
        }
        const a = await step(d, 'fetch(upload.url)', () => fetchInfo(up.url))
        d.fetchUrl = { ...a, buf: undefined }
        const b = await step(d, 'fetch("/_blob/" + id)', () => fetchInfo(`/_blob/${up.id}`))
        d.fetchBlobPath = { ...b, buf: undefined }
        const pdf = await step(d, 'pdf.js open fetched bytes', () => openPdf(a.buf))
        try {
          d.numPages = pdf.doc.numPages
          d.page1Text = await pageText(pdf.doc, 1)
          d.outline = ((await pdf.doc.getOutline()) ?? []).map((o) => o.title)
        } finally {
          await pdf.destroy()
        }
        const listed = await step(d, 'assets.list()', () => assets.list())
        d.listUsage = listed.usage
        d.listedCount = listed.assets.length
      } finally {
        const del = await step(d, 'delete', () => assets.delete(up.id))
        d.deleted = del.deleted
        const after = await fetch(`/_blob/${up.id}`).then((r) => r.status, (e) => errorInfo(e))
        d.statusAfterDelete = after
      }
      const ok = (d.fetchUrl as { same: boolean }).same && d.numPages === 2 && String(d.page1Text).includes('Hello StudyDesk')
      return ok ? 'pass' : 'fail'
    },
  },
  {
    id: 'pdfjs-worker',
    name: 'pdf.js worker starts; page renders to JPEG',
    usesClaude: false,
    async run(d) {
      d.workerUrl = workerUrl.replace(location.origin, '<origin>')
      // 1. Raw module worker from the page's own file.
      d.rawWorker = await new Promise<Record<string, unknown>>((resolve) => {
        let w: Worker
        try {
          w = new Worker(workerUrl, { type: 'module' })
        } catch (e) {
          resolve({ constructed: false, error: errorInfo(e) })
          return
        }
        const done = (r: Record<string, unknown>) => {
          w.terminate()
          resolve(r)
        }
        w.onerror = (e) => done({ constructed: true, error: e.message || 'error event' })
        w.onmessage = () => done({ constructed: true, posted: true })
        setTimeout(() => done({ constructed: true, posted: false, error: null }), 3000)
      })
      // 2. pdf.js through PDFWorker, as the app will use it.
      const pdf = await step(d, 'open generated PDF', () => openPdf(TEST_PDF()))
      try {
        d.realWorker = pdf.realWorker
        d.numPages = pdf.doc.numPages
        d.page1Text = await pageText(pdf.doc, 1)
        d.outline = ((await pdf.doc.getOutline()) ?? []).map((o) => o.title)
        const jpeg = await step(d, 'render page 1 to JPEG', () => pageJpeg(pdf.doc, 1))
        d.jpeg = { type: jpeg.type, bytes: jpeg.size }
      } finally {
        await pdf.destroy()
      }
      return pdf.realWorker && d.numPages === 2 ? 'pass' : 'fail'
    },
  },
  {
    id: 'browser',
    name: 'Sandbox: storage, canvas, hash routing, clipboard',
    usesClaude: false,
    async run(d) {
      try {
        localStorage.setItem('studydesk.check', '1')
        d.localStorage = localStorage.getItem('studydesk.check') === '1'
        localStorage.removeItem('studydesk.check')
      } catch (e) {
        d.localStorage = errorInfo(e)
      }
      d.indexedDB = await new Promise((resolve) => {
        try {
          const r = indexedDB.open('studydesk-check', 1)
          r.onupgradeneeded = () => r.result.createObjectStore('kv')
          r.onsuccess = () => {
            const db = r.result
            const tx = db.transaction('kv', 'readwrite')
            tx.objectStore('kv').put(new Uint8Array([1, 2, 3]), 'k')
            tx.oncomplete = () => {
              db.close()
              resolve(true)
            }
            tx.onerror = () => resolve(errorInfo(tx.error))
          }
          r.onerror = () => resolve(errorInfo(r.error))
          setTimeout(() => resolve('no answer in 5 s'), 5000)
        } catch (e) {
          resolve(errorInfo(e))
        }
      })
      d.randomUUID = typeof crypto.randomUUID === 'function'
      const jpeg = await canvasBlob('image/jpeg').catch((e: unknown) => errorInfo(e))
      d.canvasJpeg = jpeg instanceof Blob ? { type: jpeg.type, bytes: jpeg.size } : jpeg
      d.inIframe = window.self !== window.top
      d.clipboardApi = typeof navigator.clipboard?.writeText === 'function'
      // Hash routing: only #name hashes are promised to work (SPEC.md 4.4).
      const before = location.hash
      d.hashBefore = before
      d.hash = await new Promise((resolve) => {
        const target = '#check-route-1'
        let fired = false
        const onChange = () => {
          fired = true
        }
        window.addEventListener('hashchange', onChange)
        try {
          location.hash = target
        } catch (e) {
          window.removeEventListener('hashchange', onChange)
          resolve({ error: errorInfo(e) })
          return
        }
        setTimeout(() => {
          window.removeEventListener('hashchange', onChange)
          const r = { readBack: location.hash, hashchangeFired: fired }
          try {
            location.hash = before || 'check'
          } catch {
            // ignore
          }
          resolve(r)
        }, 500)
      })
      const h = d.hash as { readBack?: string; hashchangeFired?: boolean }
      return d.localStorage === true && d.indexedDB === true && h.readBack === '#check-route-1' && h.hashchangeFired
        ? 'pass'
        : 'info'
    },
  },
]

// ---------- page wiring ----------

const results: Record<string, TestResult> = Object.fromEntries(TESTS.map((t) => [t.id, { status: 'not run' as Status }]))
const env: Record<string, unknown> = {
  userAgent: navigator.userAgent,
  origin: location.origin,
  path: location.pathname,
  hasWindowClaude: typeof window.claude?.use === 'function',
}

const reportBox = document.getElementById('report') as HTMLTextAreaElement
const rows = new Map<string, { status: HTMLElement; detail: HTMLElement; button: HTMLButtonElement }>()

function refresh(id: string) {
  const r = results[id]
  const row = rows.get(id)!
  row.status.textContent = r.status + (r.ms !== undefined ? ` (${r.ms} ms)` : '')
  row.status.className = `status ${r.status === 'not run' ? '' : r.status}`
  row.detail.textContent = r.detail ? JSON.stringify(r.detail, null, 1) : ''
  reportBox.value = formatReport(env, results, new Date())
}

const busy = new Set<string>()
async function runTest(t: CheckTest) {
  if (busy.has(t.id)) return
  busy.add(t.id)
  const row = rows.get(t.id)!
  row.button.disabled = true
  const detail: Detail = {}
  results[t.id] = { status: 'running', detail }
  refresh(t.id)
  const start = t0()
  try {
    const status = await t.run(detail)
    results[t.id] = { status, ms: since(start), detail }
  } catch (e) {
    detail.error = errorInfo(e)
    results[t.id] = { status: 'fail', ms: since(start), detail }
  } finally {
    busy.delete(t.id)
    row.button.disabled = false
    refresh(t.id)
  }
}

const tbody = document.getElementById('tests')!
for (const t of TESTS) {
  const tr = document.createElement('tr')
  const name = document.createElement('td')
  name.className = 'name'
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = t.name
  button.addEventListener('click', () => void runTest(t))
  name.append(button)
  if (t.usesClaude) {
    const tag = document.createElement('div')
    tag.className = 'claude'
    tag.textContent = '(uses Claude)'
    name.append(tag)
  }
  const status = document.createElement('td')
  const detailCell = document.createElement('td')
  const pre = document.createElement('pre')
  detailCell.append(pre)
  tr.append(name, status, detailCell)
  tbody.append(tr)
  rows.set(t.id, { status, detail: pre, button })
  refresh(t.id)
}

document.getElementById('run-local')!.addEventListener('click', async (ev) => {
  const btn = ev.currentTarget as HTMLButtonElement
  btn.disabled = true
  try {
    for (const t of TESTS) if (!t.usesClaude) await runTest(t)
  } finally {
    btn.disabled = false
  }
})

const copyNote = document.getElementById('copy-note')!
document.getElementById('copy')!.addEventListener('click', async () => {
  reportBox.value = formatReport(env, results, new Date())
  try {
    await navigator.clipboard.writeText(reportBox.value)
    copyNote.textContent = 'Copied.'
  } catch {
    reportBox.focus()
    reportBox.select()
    copyNote.textContent = 'Copy was blocked here. The results are selected below: press Ctrl+C (or Cmd+C).'
  }
})
