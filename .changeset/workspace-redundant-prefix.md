---
"@typedintl/cli": patch
---

`check --workspace` reports `redundant-dynamic-prefix` for a shared package's `dynamicPrefixes` entry when the packages that import its keys read every key under it that the package itself does not. Before, only the package's own reads counted, so a shared catalogue's entries were never reported. A run that checks only some of the packages still counts only the package's own reads.
