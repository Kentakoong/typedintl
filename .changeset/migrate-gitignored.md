---
"@typedintl/cli": patch
---

`typedintl migrate --to namespaces` skips the files git ignores (build output such as `.tanstack/`, generated code): it no longer edits them, reports them or lets them decide how the app moves. It still reads what they import, as it does in every other file of the workspace, and keeps a barrel, an index or a JSON catalog one of them imports. A language file the config lists is converted even when git ignores it. `check` and `extract` never walk `.tanstack`, `.nitro`, `.vinxi` and `.wrangler` folders, as they skip `.next` and `.output`.
