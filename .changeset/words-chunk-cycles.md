---
"@typedintl/cli": patch
---

Fix two import cycles between a chunk of words and the chunk that imports it, in Vite builds with words that stay code.

- Vite 8: when a catalog imports a bundled namespace's catalog (to spread its words), the bundled catalog was left in a chunk that imported the words back, so the words ran before the catalog they import was defined. A module that only one chunk of words imports now goes into that chunk.
- Vite 6, 7 and 8: an app with its own chunking (a `manualChunks` function, or its own `codeSplitting` groups) that puts the modules its entry reaches in one chunk could fail at startup when the entry imports words that stay code: the words' chunk imported the runtime from the entry's chunk, which imports the words. Behaviour change: beside an app's own chunking, the words that another module imports statically are no longer given a chunk by typedintl and go where the app's chunking puts them. Words loaded on demand are grouped as before, and builds without their own chunking are unchanged.
