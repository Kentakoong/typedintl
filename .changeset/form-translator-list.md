---
"@typedintl/core": patch
---

`formatError`, `createFormErrorFormatter` and `formatConformErrors` take a list of translators, tried in order: the first that has an error's code translates it, and an error none has goes to `onUntranslated` / `untranslated`. Each error is mapped once. A form whose schema raises codes of its page's namespace and of a shared one writes `createFormErrorFormatter([t, tShared], options)` instead of asking each translator whether it holds the code (`t.has(code) ? page(issue) : shared(issue)`). New type: `FormTranslators`.
