---
"@typedintl/cli": patch
---

`language-file-form` also reads what a destructuring constant destructures (`const { a } = fetch("x")`), so a call there is reported like one in any other constant. The guard that refuses a catalog module nested too deep to parse safely now counts brackets inside a template's `${…}` and reads a regex as a regex (`/'/` no longer hides what follows it), and a second bound refuses a file whose brackets, counted anywhere, nest more than 2,500 deep. Such a file crashed `check` and `readCatalogFile` before.
