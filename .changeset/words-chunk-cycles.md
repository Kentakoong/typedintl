---
"@typedintl/cli": patch
---

Fix import cycles between a chunk of words and the chunk that imports it, in Vite builds with words that stay code.

- Vite 8, any build: a module that only one namespace's words import (a helper of that catalog, or a bundled namespace's catalog another catalog spreads) was left in a chunk that imported the words back, so the words ran before the module they import was defined. Behaviour change: such a module is now in the words' chunk (`typedintl-<locale>-…`), not in a small chunk of its own. A fixture with one such helper per language went from 17 scripts to 15 on Vite 8.4 (188 B less) and to 16 on Vite 8.3 (136 B more). A build with no such module is the same as before.
- Vite 6, 7 and 8, with the app's own chunking: an app that puts the modules its entry reaches in one chunk (a `manualChunks` function, or its own `codeSplitting` groups) could fail at startup when the entry imports words that stay code: the words' chunk imported the runtime from the entry's chunk, which imports the words. Behaviour change: beside an app's own chunking, the words that another module imports statically are no longer given a chunk by typedintl and go where the app's chunking puts them. Words loaded on demand are grouped as before. On Vite 6 and 7, an object `manualChunks` still turns the grouping of words off, as before (Vite 8 does not take an object).
- Vite 8: an app's groups under the older `output.advancedChunks` were dropped without a message, because the plugin sets `codeSplitting`, which Rolldown reads in its place. They are now carried into `codeSplitting`, after typedintl's own groups and with their priorities, and count as the app's own chunking.
- With such chunking, the bundler says of each of those words that it is "dynamically imported by" its namespace "but also statically imported by" the entry. That import is typedintl's own and nothing in the app can change it, so the plugin drops that one warning: for words of a namespace's main language, and for words only typedintl's own modules import. The app's own code importing another language's words statically still gets the warning: those words load with that code in every language.

- Vite 8: the modules only one words chunk imports are found by reading forward from the words, without recursion and once per build, so an app whose modules import each other through thousands of levels builds, and a build with no words that stay code reads nothing.

The README's notes on `plural-completeness` and `plural-invalid-category` describe the fixed Node 22.13 list the check compares with.
