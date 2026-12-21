---
"@typedintl/cli": patch
---

Fix a Vite 8 build that failed with "a static import cycle" when an app has a bundled namespace and 24 or more namespaces its entry reaches, with module preload on (Vite's default).

A bundled namespace loads its other languages with an `import()`, which calls Vite's preload helper. The helper stayed with the entry, or with an app's own `codeSplitting` group of the entry's modules (`tags: ["$initial"]`), so the chunk of the namespace descriptors imported the entry that imports it. The helper is now in typedintl's runtime chunk whenever a descriptor calls it, where no group of the app can move it. An app needs no group of its own for `vite/preload-helper`, and one it has changes nothing. Builds without a bundled namespace are byte for byte the same. Vite 6 and 7 were not affected.
