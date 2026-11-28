---
"typedintl": patch
"@typedintl/cli": patch
---

Faster runtime and CLI, with identical output.

- `t()`: `{name}` interpolation without a regex, a single tag scanner, and path lookups that skip the walk for flat keys (about 2× faster with params, 3× for rich text). Unclosed-tag recovery is linear instead of quadratic.
- Route helpers: templates are compiled once per route table, so `match` and `withLocale` stay linear past a few hundred routes (previously a shared 256-entry cache thrashed).
- Locale detection runs as plain sequential checks, and RTL tables are built on first use.
- Production builds drop development-only error text, including the longer remediation hints in `typedintl/providers/next`.
- `typedintl check` is about 1.6× faster with 37% lower peak memory on large projects. Its output is now deterministic: catalogs merge in listing order, and errors and warnings are ordered by input rather than by completion time.
- CLI startup is about 2× faster (commands load on demand), and `gen errors` and `contract` hash and canonicalize once.
- `TYPEDINTL_NO_RAW_TRANSFER=1` turns off oxc's raw-transfer parsing, which otherwise falls back automatically if it fails.
