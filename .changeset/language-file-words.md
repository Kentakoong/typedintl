---
"@typedintl/cli": minor
"@typedintl/core": minor
---

`language-file-form` checks that a language file holds its words and nothing that runs. It reports:

- code: a function, a class or a method, also among the words, a `let`, a side-effect `import "./x.js"`, a re-export or another statement;
- a value `check` cannot read without running the file (a call, a computed key, a template with values, a constant that refers to itself), whose words were silently left unchecked before, also in a constant the words do not use (`const id = run("id")`);
- a key named `__proto__`, `constructor` or `prototype`.

The new option `["error", { wordsOnly: true }]` also holds a file to type imports, `defineMessages` from `@typedintl/core` and its words written inline in the default export, all of them strings: no named `const`, spread, `as const`, other value import, number, boolean or `null`. The option's type is `LanguageFileFormOptions` in `@typedintl/core/config`.

Behaviour change: a language file with any of these now gets a `language-file-form` error. A catalog module nested more than 1,000 brackets deep is now refused with a parse error naming the file, where a much deeper one crashed the process.
