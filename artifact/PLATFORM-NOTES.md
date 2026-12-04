# Platform notes

What the platform check page (`check/`, A-04) found on claude.ai, and the decisions
taken from it. Runtime contract: 0.2.101.

**Run 1: 4 December 2026, 13:51**, check page `A0-1`, Claude desktop app (Electron
45 / Chrome 156, Windows). The page ran in an iframe on a `*.frame.claudeusercontent.com`
origin, under a path like `/_f/<id>/`. The viewer was the owner, with edit rights
(`isOwner`, `canEdit`, `can("data.write")` and `can("assets.write")` all true).

**Status:** every test that doesn't use Claude passed. The two Claude tests
(`sample-text`, `sample-image`) were **not run yet**. They gate A2, not A1.

## Results

| # | Question (SPEC.md item) | Test | Result |
|---|---|---|---|
| V1 | Do `sample`, `db`, `assets`, `user` all resolve non-null? | `use` | **Pass.** All four resolve. The user id is present (24 chars). |
| V2 | `sample.limits()` | `limits` | **Pass.** `maxPromptBytes` 262144. images: **`maxCount` 4**, `maxInputBytes` 20,000,000, JPEG/PNG/WebP/GIF. tools: `maxCount` 16. `modelTiers`: default, complex, quick, inherit. |
| V3 | Text sample: time to first text, streaming | `sample-text` | **Not run.** |
| V4 | Image sample with a generated PNG, via `sample.json` | `sample-image` | **Not run.** |
| V5 | db write/read/query/update/delete under `data/users/<uid>` (4.2) | `db-flat` | **Pass.** Each call took about 230–430 ms. `where("_kind", "==", …)` finds the document. `update` merges, and a deleted document reads back as missing. Text like `hello <b>` comes back unchanged, as plain text. |
| V6 | Nested collections under a per-user document (4.2 [verify]) | `db-nested` | **Pass.** A child document can be written when its parent document doesn't exist, and listing the subcollection finds it. |
| V7 | `onSnapshot` delivers a confirmed write | `db-live` | **Pass.** Snapshots after a `set`: local pending at 3 ms, then server pending (`fromCache: false`) at 245 ms, then confirmed (`hasPendingWrites: false`, `fromCache: true`) at 487 ms. |
| V8 | `assets.upload` of a PDF, `fetch(url)` and `fetch("/_blob/" + id)`, pdf.js (4.3 [verify]) | `assets` | **Pass.** Upload took 472 ms, with a 32-char id, `url` = `/_blob/<id>` and type `application/pdf`. Both fetches returned 200 with identical bytes, and pdf.js opened them (2 pages, text, outline). Quota: **5,000 files, 1 GiB**. Delete took 707 ms and returned `deleted: true`, **but a fetch straight after still returned 200** (most likely a cached response). |
| V9 | pdf.js worker inside the artifact sandbox | `pdfjs-worker` | **Pass.** The module worker loads from the page's own `assets/…js`. pdf.js uses a real Worker. A page renders to a 1600 px JPEG in 232 ms. |
| V10 | localStorage / IndexedDB / clipboard / `#name` hashes (4.4) | `browser` | **Pass.** localStorage, IndexedDB, `crypto.randomUUID`, canvas JPEG and the clipboard API all exist. `location.hash = "#check-route-1"` reads back and fires `hashchange`. |

## Decisions

- **D-1 Store layout (V5, V6).** Keep one collection `data/users/<uid>`, with each
  key (`course_…`, `doc_…`, `page_…`, …) as a document. Each document gets a `_kind`
  field, which is stripped on read, so `list(kind)` is one `where` query. Nested
  collections work, but A1 doesn't need them.
  - Queries scan the whole collection, and an artifact's db holds at most 25,000
    documents. So before A3 adds `attempt_…` and `mistake_…` (which only grow),
    revisit this: group attempts into one document per skill or day, or move them
    into nested collections. Either way, the change stays behind `Store`.
- **D-2 Load timer (V7).** A cached snapshot arrives almost at once, and
  confirmation takes about 0.5 s. The 10 s timer stays as planned: one-shot `get`
  and `where().get()` calls go through `withTimeout`. Any live view added later
  clears its timer on the first snapshot with `fromCache: false`, or on an error.
  The UI treats `hasPendingWrites` as "saving…", not as an error.
- **D-3 PDF bytes (V8).** Load them with `fetch("/_blob/" + id)`. **No IndexedDB
  byte cache** and no re-select fallback: fetch worked. `Files.load` keeps its
  `file_unavailable` error for a pointer whose asset is gone.
- **D-4 Deleting a PDF (V8).** A deleted asset can still be served for a while, so
  the app must never treat a successful fetch as proof that a file exists. A
  document exists only if its `doc_…` row exists. Deleting a document removes its
  db rows first, then calls `assets.delete(id)`.
- **D-5 Upload limits (V8).** Keep 20 MB per PDF. The artifact as a whole holds
  1 GiB and 5,000 files (about 50 PDFs at the full 20 MB). A1 shows a clear error
  on `quota_or_state`. A storage meter from `assets.list().usage` is optional, for A4.
- **D-6 Images (V2).** At most **4 images per call**. The vision pass sends 1 (the
  page). A figure explanation sends at most 2 (page + crop). Read `maxCount` from
  `limits()` and never assume a larger number.
- **D-7 pdf.js (V9).** Use v6.5.438 with the worker emitted as `.js` and loaded
  through `PDFWorker`; this setup is proven. Rendering is fast enough to make page
  JPEGs on demand (SPEC.md 5).
- **D-8 Routing and storage (V10).** Hash routes (`#library`, `#course-<id>`,
  `#doc-<id>-p<n>`, `#review`) work. localStorage and IndexedDB work, and stay for
  per-browser conveniences only (zoom, pane widths), wrapped in try/catch. "Copy"
  uses `navigator.clipboard.writeText`, with select-the-text as the fallback.
- **D-9 Model tiers (V2).** `quick`, `default` and `complex` are all offered, as
  SPEC.md DA-2 assumes. `inherit` exists but isn't used.

## Still to verify (before A2)

- V3 and V4: open the published check page, press the two "(uses Claude)" tests,
  and paste the copied report. Then record here the time to first text, the
  streaming behaviour, `modelTierApplied`, and whether the PNG was read correctly.
