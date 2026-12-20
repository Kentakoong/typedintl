---
"@typedintl/cli": patch
---

Reading a catalog nested deeply enough to crash the parser no longer leaves a core file behind where the system writes them. The separate process that tries such a catalog first now runs with core dumps off, so a refused catalog costs a moment, not gigabytes of disk and seconds of waiting.
