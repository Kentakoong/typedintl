---
"@typedintl/cli": patch
---

`language-file-form` reports a destructuring `const` (`const { a } = value`, `const [b = run()] = []`) as code: destructuring runs defaults, computed keys and getters, and words never need it.
