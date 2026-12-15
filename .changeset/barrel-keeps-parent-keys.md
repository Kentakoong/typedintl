---
"@typedintl/cli": patch
---

`typedintl migrate --to ts` keeps a namespace's own keys under a folder that a child namespace also nests in: the barrel spreads the parent module's object at that key before the child's.
