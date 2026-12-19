---
"@typedintl/cli": patch
---

`typedintl migrate --to namespaces` reads what a file imports from its parsed code. A `from "x"` in a comment or a string no longer counts as an import, which kept unused barrels, reported aliases nothing imports, or moved an app that only mentions the split loader.
