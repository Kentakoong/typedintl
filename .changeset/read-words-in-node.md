---
"@typedintl/core": patch
---

The README now shows how Node tooling (a build script, a test helper) reads one namespace's words in one locale without writing its own parser: `defaultWords(namespace)` for the main language, and `import()` of any other language's file, whose default export is a plain object. A test checks it in plain Node with a `.ts` and a JSON file.
