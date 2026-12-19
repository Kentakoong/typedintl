---
"@typedintl/cli": patch
---

`typedintl migrate --to namespaces` lists every `preload(locale)` call that names no namespaces under "left to review": it loaded the whole locale before, and loads nothing under `load: namespaces()`.
