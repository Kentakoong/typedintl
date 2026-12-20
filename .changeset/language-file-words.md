---
"@typedintl/cli": minor
"@typedintl/core": minor
---

`language-file-form` checks that a language file holds its words and nothing that runs. It reports:

- code: a function, a class, a `let`, a re-export or another statement;
- a value `check` cannot read without running the file (a call, a computed key, a template with values), whose words were silently left unchecked before;
- a key named `__proto__`, `constructor` or `prototype`.

The new option `["error", { wordsOnly: true }]` also holds a file to type imports, `defineMessages` from `@typedintl/core` and its words written inline in the default export: no named `const`, spread, `as const` or other value import. The option's type is `LanguageFileFormOptions` in `@typedintl/core/config`.

Behaviour change: a language file with any of these now gets a `language-file-form` error.
