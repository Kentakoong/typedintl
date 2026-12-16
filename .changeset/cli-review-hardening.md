---
"@typedintl/cli": minor
---

`typedintl contract pull` takes `--frozen` (refuse a registry whose hash differs from the lock's)
and `--expect-sha256 <hex>` for CI, and without `--gen` it regenerates the targets the lock
records instead of dropping them. The contract commands validate a registry as written, not only
its canonical projection, and a rename now needs the same last segment or the same params.
Registry sources never echo a fetched body and refuse credentials in the query string.

The Next.js JSON loader emits parsed data, never a catalog's source text, and the JSON
source-map parser rejects what `JSON.parse` rejects. Reports escape control and format
characters (the GitHub formatter escapes ESC). `check --workspace` handles any number of
diagnostics; an empty run is decided per package and says why it fails; unexpected positionals
are refused and `-v` is read only as the first argument. The scanner binds parameters, local
shadows and `for`/`catch`/`switch` scopes. Named config files are found with `stat`, excluded
directories are pruned, and more cache directories are skipped. Workspace boundaries are anchored
at the logical root, and symlinked catalog directories outside the project are skipped. Catalog
constants are evaluated once within a node budget, and several regular expressions no longer
backtrack.

`import` keeps numeric keys as object keys. XLIFF import decodes character references, keeps
CDATA literal, skips units with inline elements, and reads groups and every file; PO import reads
an empty `Language` header, keeps a source's trailing whitespace, and refuses entries that differ
only by `msgctxt`. `migrate` escapes ICU text in one pass, keeps a lone `_other` key, maps `_zero`
to the CLDR `zero` category where a locale has one, gives reserved words a binding name, and
names the file of a JSON error. Vite JSON catalogs over 10 kB register refs instead of a second
copy, node_modules importers keep the ICU parser in Next.js as in Vite, and the IR cache evicts
the least recently used templates.

Generated code: `gen errors --lang ts` emits no `__proto__` key; the Go and Python runtimes
refuse enum values the registry does not declare; Python's `problem_response` never raises; Go
stops at cyclic params. `import-registry` warns about what it drops.

Breaking (behaviour changes, pre-1.0): `contract pull` without `--gen` keeps the lock's targets; commands
refuse unexpected positionals (`typedintl check apps/web` exits 2) and `-v` after a command is an
unknown option; `contract diff` exits 2 on an invalid registry; registry URLs with a secret-like
query parameter are refused; PO import refuses a msgid that appears twice, PO export refuses the
empty key, and XLIFF import refuses files in several languages (`importCatalog` results gain
`skipped.inline`); `migrate` keeps a lone `_other` key, writes `zero` instead of `=0` for locales
with a CLDR `zero` category, and appends `_` to reserved-word bindings; generated Go and Python
code refuses undeclared enum values.

The build plugins resolve the project root to its real path and compare module ids, importers
and watched files by real path too. A project under a symlinked directory (macOS's `/var` is
`/private/var`) precompiles `../` catalogs as its real path does, and Vite's hook filters match ids
under both paths (`resolve.preserveSymlinks`).

Migration: pass paths through `--cwd` or the config instead of positionals, put global flags such as `-v` before the command, fix registry URLs that carry credentials in the query (use a header or environment variable), remove duplicate PO msgids, and re-run `migrate` and `contract pull` to pick up the new output.
