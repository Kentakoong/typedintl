---
"@typedintl/cli": patch
---

`typedintl import --base <ref>` ports a branch's translation file in one command. It imports only the keys whose value changed between the file at that git revision and `--in`, so the branch's own edits win and text the language files changed since stays. `--prune` (with `--base` only) also removes the keys the file held at that revision and lacks now. `migrate` notes i18next context keys other than `_male` and `_female` (`greeting_formal` beside `greeting`), which it keeps as plain keys.
