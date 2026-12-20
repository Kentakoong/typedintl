---
"@typedintl/cli": minor
---

New `readCatalogFile(file, source?)` reads one catalog file synchronously without running it, the way `typedintl check` reads it. It returns the file's `words` (plain objects, lists and strings) and its `messages`, every string by dotted key. A `.json` file is read as JSON. It reads any file, inside a typedintl project or not, which suits tests and scripts. It returns only words, and throws a `SyntaxError` that names the file and the position when it cannot: the file does not parse, exports no object, holds a value only running it gives, holds something that is not words (a function, a class, a method, a number, a boolean, `null`, a constant that refers to itself), has a key named `__proto__`, `constructor` or `prototype`, or nests deeper than the runtime reads.
