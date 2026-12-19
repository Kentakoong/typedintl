---
"@typedintl/cli": patch
---

`typedintl migrate --to namespaces` lists what reads a main-language file as plain words (`expect(words()).toEqual(en)`, `en.title`, through a barrel, `typeof en`), by file and line. The file's default export is a namespace after the run, so such code stopped having the words with no error. Each barrel line that re-exports such a file is listed as well, in every form (`export … from`, `export * as`, an import exported by name or as the default). It looks in every script of the workspace, in packages with no typedintl config too (a service, a Node script), which it never edits, and keeps the files they import. `require("…")` counts as an import.

A JSON catalog that stays next to the `.ts` file with its words, because something still imports it, is listed with what imports it, on every run until it is gone.
