---
"@typedintl/cli": patch
---

`typedintl check` no longer gives different plural results on different Node versions. Newer ICU data (Node 26) adds a few plural categories (Vietnamese cardinal `one`, Spanish ordinal `one`, Afrikaans ordinal `few`, Bulgarian ordinal `one`, `two` and `few`). A catalog that leaves them out is still complete, and a catalog that writes them is not reported as having an impossible branch, on any Node version.
