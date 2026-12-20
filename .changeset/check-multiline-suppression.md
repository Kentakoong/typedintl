---
"@typedintl/cli": patch
---

`// typedintl-ignore-next-line -- reason` silences a translation call written over several lines when it is above the call's first line or above the line of its key. Before, a comment above the key's line silenced nothing, and the call's `dynamic-key` was still reported.
