---
"@typedintl/cli": patch
---

`typedintl migrate --to namespaces` skips the files git ignores (build output such as `.tanstack/`, generated code): it no longer edits them, reports them or lets them decide how the app moves. `check` and `extract` never walk `.tanstack`, `.nitro`, `.vinxi` and `.wrangler` folders, as they skip `.next` and `.output`.
