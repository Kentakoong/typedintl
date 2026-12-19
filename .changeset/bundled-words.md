---
"@typedintl/core": patch
"@typedintl/cli": patch
---

`bundledWords(ns)` from `@typedintl/core/namespace` reads a namespace's words in every language, synchronously and with no i18n instance: for an error page outside the provider, a chunk that failed to load, or a `missing` callback. The namespace's main-language file opts in with `defineMessages({ ... }, { bundled: true })`; the Vite plugin, `withTypedintl` and the Node register hook then build every language's words into the code that imports it, in one copy, with no words chunk, preload or payload of its own, and it counts as loaded in every locale. Every importer ships every language, so keep such namespaces small. The words are frozen, and a language file with no words in its default export throws, naming the namespace and the language, rather than show the main language. In an import cycle (a language file that imports a module that reads the namespace) the error says so.

`typedintl check` counts `bundledWords(ns)` as a use of the whole namespace, and reports `defineMessages` options that are not a literal `{ bundled: true }`. `typedintl migrate --to namespaces` turns a record of language files imported by path (`{ en, th }`) into it, without the type written on the record, and lists a file that reads them another way, left as it was.
