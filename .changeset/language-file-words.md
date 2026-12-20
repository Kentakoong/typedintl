---
"@typedintl/cli": minor
"@typedintl/core": minor
---

`language-file-form` checks that a language file holds its words and nothing that runs. It reports:

- code: a function, a class or a method, also among the words, a `let`, a side-effect `import "./x.js"`, a re-export or another statement;
- a value `check` cannot read without running the file (a call, a computed key, a template with values, a constant that refers to itself), whose words were silently left unchecked before, also in a constant the words do not use (`const id = run("id")`);
- a destructuring `const` (`const { a } = value`, `const [b = run()] = []`): destructuring runs defaults, computed keys and getters, and words never need it;
- a key named `__proto__`, `constructor` or `prototype`.

The new option `["error", { wordsOnly: true }]` also holds a file to type imports, `defineMessages` from `@typedintl/core` and its words written inline in the default export, all of them strings: no named `const`, spread, `as const`, other value import, number, boolean or `null`. The option's type is `LanguageFileFormOptions` in `@typedintl/core/config`.

Behaviour change: `language-file-form` now reports a destructuring `const`, and a language file with any of the things above now gets a `language-file-form` error.
