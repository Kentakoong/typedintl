---
"@typedintl/cli": patch
---

Fewer false positives in `typedintl check`:

- `plural-completeness` no longer asks for a CLDR category that exact `=N` branches make unreachable. A category counts as covered when, in that locale, it matches only whole numbers that all have `=N` branches (with `offset:` applied): English and German `one` with `=1`, Arabic `zero` with `=0`. French `one` (also 0 and 1.5) and Russian `one` (1, 21, 31, …) are still reported. The sets are probed from `Intl.PluralRules` once per locale.
- A symlink out of the project root is still never followed, but the "Skipping symlink" warning now appears only when the check could have read it: a file the source or catalog patterns match and the ignore list keeps, or a directory a pattern reaches into. Symlinked tool configs such as `.oxfmtrc.json` are skipped silently.
- `hardcoded-text` skips text whose element is `<style>`, `<script>`, `<code>`, `<pre>`, `<kbd>` or `<samp>`, a single PascalCase name of two or more words (`DateField`), and lowercase host or path pieces without spaces (`preview.` before `{brand}`). Single words ("Save"), sentences ("Saved.") and bare lowercase words are still reported.
