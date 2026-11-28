---
"@typedintl/cli": minor
---

Error contract distribution and checks.

- `typedintl contract pull [--from <path|https URL|git+https URL>] [--gen ts:<file>]` vendors an error registry, validates it, generates files from it and writes `errors.registry.lock.json` (`source`, `name`, `version`, `sha256` of the canonical contract without documentation, and a hash per generated file). HTTPS fetches follow redirects only to https, are limited to 10 MB and time out; `git+https://host/repo.git#[ref:]path` uses a shallow sparse clone. Paths stay inside the workspace root unless `--allow-outside-root`.
- `typedintl contract check [--against <src>]` fails CI when the vendored registry differs from its lock, generated files are missing, stale or edited, or the source has drifted (the changes are listed with their class). Formats: `pretty`, `json`, `github`.
- `typedintl contract diff <old> <new> [--require-bump]` classifies every change as patch, minor, major or forbidden (rename, reuse of a retired code, removal from `retired`) and fails when the version bump is smaller than the changes.
- `typedintl check --render-errors` renders every error code in every locale through the runtime with sample params and reports `error-render-failed` (throws, empty, leftover `{placeholder}`, echoed key).
- New `typedintl check` rules with `errors.registry`: `error-generic-missing`, `error-title-has-params` and `error-action-parity`.
- `typedintl import-registry --from code-list-v3 <file>` converts a code-list schema v3 registry (`--from typedintl` normalizes a typedintl one).
- Programmatic API: `pullContract`, `checkContract`, `registryHash`, `diffRegistries`, `versionBump`, `loadRegistrySource`, `importRegistry`.
- `contract pull --gen` also takes `go:<file>[,package=<name>]` and `py:<file>`. Every generated file goes into the lock (Go runtime files included), so `contract check` reports stale or edited Go and Python output; Go files are regenerated with the package name of their `package` clause. `examples/go-api` now pulls its contract this way and runs `contract check` in `pnpm examples:check`.
- `contract check` compares with the lock's `source` when `--against` is omitted and the source is a local path that exists. Network sources are never fetched implicitly: pass `--against <url>`.
- New `typedintl check` rule `error-param-type-mismatch`: each ICU argument of an error message must fit its param type (numbers: `{n}`, `{n, number}`, `plural`, `selectordinal`; strings: `{s}`, `select`; booleans: `select` over `true`/`false`/`other`; enum, list, datetime, date, duration_seconds, money, bytes and currency: plain `{x}`).
- Every file the CLI writes goes through one helper: it refuses a target that is a symlink (dangling ones too) or that resolves outside the workspace root through a symlinked directory, writes a temporary file next to the target (`O_EXCL | O_NOFOLLOW`) and renames it over the target. `contract pull` checks every output (registry, lock, generated and Go runtime files) before writing any.
- The lock records the `--gen` targets (`lang`, `out`, Go `package`). `contract check` regenerates every target and compares every file it produces (runtime files included); a lock whose `generated` list leaves out or adds a file fails (`contract-lock-mismatch`).
- `contract check --against` decides drift by `registryHash`; documentation-only differences are printed as information and pass.
- `contract diff`: description changes are patch at every depth, adding an optional list-item field is minor (a required one major), `retired[].since` / `reason` edits are patch and listed, and changing `surface` away from `field` is major (its field error constructors disappear).
- `import-registry` warns about duplicate codes (the first definition is kept) and reports `__proto__` codes instead of dropping them.
- `error-param-type-mismatch` explains why `{n, select}` does not fit a number param (use `plural` with exact cases, `selectordinal` or `{n}`).
- `examples/go-api` caps request bodies at 1 MiB (413 `request.body_too_large`), sets server timeouts, echoes only well-formed `X-Request-Id` values and rejects display-name emails.
