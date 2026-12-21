---
"@typedintl/cli": patch
---

Vite 8 builds of apps with many namespaces load fewer, larger startup files. The small files that each namespace used to add to the first load are now one file, and the library code it uses is a separate file that an edit to your words does not rename.
