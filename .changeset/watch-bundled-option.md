---
"@typedintl/cli": patch
---

`vite build --watch` rebuilds a namespace as the other kind when `{ bundled: true }` is written or removed, and when a language file is removed (which failed the build). A language file written back on its own starts no rebuild: the next edit of a watched file picks it up. On Vite 6 and 7 a rebuild also computes again what each `import()` preloads.
