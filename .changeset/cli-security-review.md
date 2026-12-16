---
"@typedintl/cli": patch
---

Hardening from the pre-release security review:

- The build plugins escape terminal control characters (ANSI and OSC sequences, bidi overrides) in every warning and error that can show a file name or catalog text.
- Trailing-run regexes in workspace parsing, report path prefixes, `compile --check` and the Vite catalog filter are replaced by loops, so long runs of spaces, slashes or newlines take linear time.
- The build plugins refuse a catalog nested deeper than 64 levels, the runtime's limit, naming the key and its `file:line:column`. Such a catalog used to be marked trusted and then throw in development.
- Generated and vendored registries point `$schema` at `https://unpkg.com/@typedintl/core/schema/errors-registry-1.json`, the schema file of the published package.
