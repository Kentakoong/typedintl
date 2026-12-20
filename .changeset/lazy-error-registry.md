---
"@typedintl/core": minor
"@typedintl/cli": minor
---

An app can keep its error registry out of the first load. `createErrorClient` and `bindErrors` take a loader in place of the registry, `createErrorClient(() => import("./api-errors"), { intl })`, and the types come from the module. The module is fetched on the first `parse()` (or `preload()`) and shared by every client of a binding. `parse()` and `throwIfProblem()` wait for it; the synchronous methods give the generic copy until it arrives and start the load. Every client has `ready` and `preload()`, and a failed load is reported to `onIssue` as `registry-load-failed` and tried again by the next call.

`typedintl gen errors --lang ts` writes a compact module with only what the runtime reads: no defaults (`params: {}`, `retryable: false`, `safeDetails: false`, the `server` origin, the `toast` surface), no `since`, `description`, `deprecated`, domain owners or retired reasons, none of the transport codes `defineErrors` adds itself, and one code per line. For a registry of about 1,100 codes the source is 76% smaller (341 KB to 82 KB), and what it adds to a minified bundle is 64% smaller (205 KB to 73 KB, 10.7 to 6.6 KiB gzip). Types are inferred from the literal as before. `--titles` keeps each code's `title`, the message of a code without a catalog entry.

Behaviour change: `gen errors --lang ts` no longer writes `title` (pass `--titles`), `since`, `description` or `deprecated`, so a TypeScript server built from the module sends problem titles from the catalog or the code, not the registry. The generated file's header hash still covers the full contract. `--lang json`, `go` and `py` keep every field.
