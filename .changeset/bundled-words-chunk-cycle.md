---
"@typedintl/cli": patch
---

A Vite 8 build no longer crashes at startup when a bundled namespace's words import other modules, such as a German file that spreads the English one: with many namespaces, the words and the chunk of descriptors imported each other. A chunk import cycle between the entry and the descriptors now fails the build with an error, instead of a warning and an app that does not start.
