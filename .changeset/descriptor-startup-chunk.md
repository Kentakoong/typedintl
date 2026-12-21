---
"@typedintl/cli": patch
---

On Vite 8 (Rolldown) the Vite plugin puts the namespace descriptors that an entry reaches into one chunk. Each lazy `import()` is hoisted with its namespaces, so the entry reaches the descriptors of every lazy page, and each descriptor is also read by the lazy chunks. In a TanStack Start app with about 100 such namespaces, Rolldown made a chunk of a few hundred bytes for each, all in the startup imports: a 388-chunk startup closure became 220 chunks, and 690,718 bytes gzipped became 652,053. The chunk holds the descriptors and what they import, so it never imports back from the entry. It is made only when the entry reaches at least 24 descriptors and only in client builds; a descriptor that only lazy pages read stays with its pages, and on Vite 6 and 7 nothing changes.
