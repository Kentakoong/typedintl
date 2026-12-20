---
"@typedintl/cli": minor
---

`typedintl import --base <ref>` ports a branch's translation file into the language files in one command. It compares three versions: the file now, its copy at that git revision (`--base <ref>:<path>` names the copy for a file outside the repository), and the language files. Only the keys the branch changed are imported, so text the target changed since stays. A key both sides changed (or the target deleted) stops the import, unless `--on-conflict ours` or `theirs` says which side wins. A list is one value. `--prune` (with `--base` only) also removes the keys the branch removed, never one the file still lists untranslated or fuzzy. It keeps keys the target added below a removed object, names a removed namespace for you to delete, and reports keys other locales still hold. `migrate` notes i18next context keys other than `_male` and `_female` (`greeting_formal` and `greeting_casual` beside `greeting`), which it keeps as plain keys.
