---
"@typedintl/cli": patch
---

`language-file-form` reports a destructuring `const` (`const { a } = value`, `const [b = run()] = []`) as code: destructuring runs defaults, computed keys and getters, and words never need it. The guard that refuses a catalog module nested too deep to parse safely now counts brackets inside a template's `${…}` and reads a regex as a regex (`/'/` no longer hides what follows it), and a second, looser bound counts brackets anywhere, up to 2,500 deep.
