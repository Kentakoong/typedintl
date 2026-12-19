---
"@typedintl/cli": patch
---

`vite build --watch` rebuilds a namespace as the other kind when `{ bundled: true }` is written or removed, and when a language file is removed (which failed the build) or written again. On Vite 6 and 7 a rebuild also computes again what each `import()` preloads.
