---
"@typedintl/cli": minor
---

The registry import format for a schema `"version": 3` registry whose codes are a list of `{ code, ... }` objects is named `code-list-v3` (`import-registry --from code-list-v3`, `--from-format code-list-v3`, `"sourceFormat": "code-list-v3"` in the lock). Fields it has no typedintl equivalent for are kept in `extensions["x-code-list"]`, and an import without a `name` is called `errors`.

Breaking: the format, its extension key, the lock's `sourceFormat` value and the default contract name were renamed. Migration: pass `code-list-v3` where you passed 0.1.0's vendor-named schema v3 format (in `--from` and `--from-format`), read `extensions["x-code-list"]`, and re-run `typedintl contract pull` to rewrite the lock.
