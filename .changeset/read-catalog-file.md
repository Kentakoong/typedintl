---
"@typedintl/cli": minor
---

New `readCatalogFile(file, source?)` reads one catalog file synchronously without running it, the way `typedintl check` reads it. It returns the file's `words` (plain objects, lists and strings) and its `messages`, every string by dotted key. A `.json` file is read as JSON. It reads any file, inside a typedintl project or not, which suits tests and scripts. It throws a `SyntaxError` that names the file and the position when the file does not parse, exports no object, or holds a value only running it gives.
