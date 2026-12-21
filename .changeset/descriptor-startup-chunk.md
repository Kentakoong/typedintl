---
"@typedintl/cli": patch
---

Vite 8 builds of apps with many namespaces load fewer, larger startup files. The small files that each namespace used to add to the first load are now one file, and the library code that file imports stays in its own file, which a change to your words does not rename.
