---
"@typedintl/cli": patch
---

`typedintl check` no longer gives different plural results on different Node versions. Newer ICU data (Node 26) adds plural categories (for example Galician `many`, Vietnamese `one`, Spanish ordinal `one`) and older data lacks some. The check now compares the runtime's categories with a fixed list of what Node 22 reports: a catalog must write the categories both have, and may write any that either has. A catalog written for one Node version passes on the others, and nothing needs updating when a new Node adds categories.
