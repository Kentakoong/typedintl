---
"@typedintl/cli": patch
---

`typedintl check` reads plural categories the same way for alias language tags (`vie`, `spa`, `bul`, `ara`, `iw`, `in`, `sh`, `mo`) as for their usual codes, on every Node version. A language with no plural data on Node 22 (`cv`, `kok`, `tg`) requires only `other`, so its result no longer depends on the Node version either.
