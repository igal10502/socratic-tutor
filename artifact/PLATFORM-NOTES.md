# Platform notes

What the platform check page (`check/`, A-04) found on claude.ai, and the decisions
taken from it. Runtime contract: 0.2.101.

**Status: waiting for results.** Publish the check page, run it, and paste the
copied report back to Claude Code; this file is then filled in before A1 starts.

## Checked locally (no `window.claude`, Vite preview in a desktop browser)

| Test | Result |
|---|---|
| pdf.js module worker from the page's own `.js` file | starts; pdf.js uses the real Worker (not the main-thread fallback) |
| Generated 2-page PDF | opens; page text and both outline entries read back |
| Page 1 → JPEG at 1600 px, quality 0.85 | works (about 27 KB for a text-only page) |
| localStorage, IndexedDB, `crypto.randomUUID`, canvas JPEG | all work |
| `#name` hash routing | `hashchange` fires, hash reads back |
| Runtime tests (`use`, `limits`, `sample`, `db`, `assets`) | fail cleanly with `null_capability`, as expected outside claude.ai |

## To verify on claude.ai

| # | Question (SPEC.md item) | Test | Result | Decision |
|---|---|---|---|---|
| V1 | Do `sample`, `db`, `assets`, `user` all resolve non-null? | `use` | | |
| V2 | `sample.limits()`: `images.maxCount`, `maxInputBytes`, `mediaTypes` | `limits` | | |
| V3 | Text sample: time to first text, streaming calls | `sample-text` | | |
| V4 | Image sample with a generated PNG, via `sample.json` | `sample-image` | | |
| V5 | db write/read/query/update/delete under `data/users/<uid>` (4.2) | `db-flat` | | |
| V6 | Nested collections under a per-user document (4.2 [verify]) | `db-nested` | | |
| V7 | `onSnapshot` delivers a confirmed write | `db-live` | | |
| V8 | `assets.upload` of a PDF, `fetch(url)` and `fetch("/_blob/" + id)` return the same bytes, pdf.js opens them (4.3 [verify]) | `assets` | | |
| V9 | pdf.js worker starts inside the artifact sandbox | `pdfjs-worker` | | |
| V10 | localStorage / IndexedDB / clipboard / `#name` hashes in the sandbox (4.4) | `browser` | | |

## Current defaults (until the results say otherwise)

- **Store layout:** one collection `data/users/<uid>`; each key (`course_…`, `doc_…`, …)
  is a document in it, with a `_kind` field so `list(kind)` is one `where` query.
  The field is stripped on read. Hidden behind `Store`, so it can change.
- **PDF bytes:** loaded with `fetch("/_blob/" + id)`. No IndexedDB byte cache yet;
  add it only if V8 shows `fetch` fails.
- **pdf.js:** v6.5.438 (same as `frontend/`), worker emitted as `.js`.
