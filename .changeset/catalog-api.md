---
"@typedintl/cli": minor
---

`@typedintl/cli` exports `loadCatalogs` and `readIcu`. `loadCatalogs({ cwd, workspace })` reads a project's catalogs, or every package's in a workspace (from `sources` too), as one message per key and locale, the default locale's first, with its file and position. `readIcu(message)` returns an ICU message's arguments (with their formatting), params, tags and visible text.

`customRules` names a module of your own message rules, relative to the config (`customRules: "./typedintl.rules.ts"`, an ES or CommonJS module). Only `typedintl check` imports it, so the rules stay out of the app's bundle. A rule is `{ id, severity?, locales?, check }`: `check` is synchronous and gets each message (locale, key, namespace, text, arguments, the default locale's message). Set a rule's `scope/name` in `rules` and `overrides` like a built-in rule; an ID the module does not declare is a config error. A rule that throws or returns a promise is reported once and stops running.

A rule with options takes `[severity, options]` in `rules`; `overrides` set a severity only. New rules, none of them a warning or an error by default (other rules new in this release can fail a check: see `undefined-typed-key`, `empty-message`, `plural-invalid-category`, `plural-parity` and `zod-check-params`):

- `untranslated` (info): a translation equal to the default locale's text, from two words up, reading each locale's script (kana is Japanese only; Han shared by Chinese and Japanese is skipped); options `allow`, `ignore`, `minWords`.
- `hand-formatted-value` (info): in the default locale, a range of two dates joined by a dash, a currency sign or common code beside an argument, a unit after a number, a literal date, time or grouped number.
- `space-joined-translations` (info): two translations joined with a typed space (`t(a) + " " + t(b)`, a template, `join(" ")`, JSX), or a translation joined by a space to prose (`[t("a"), note].join(" ")`, `t("a") + " " + description`, a template that appends a translation after a space), and points to `joinSentences`. It reports only in a project with Chinese or Japanese, the locales `sentenceSeparator` writes without a space, and not in test files. A value, a class name or a spread is no sentence.
- `suppression-without-reason` and `stale-suppression` (info): write `// typedintl-ignore-next-line -- reason`; a comment that silences nothing, such as one above a key the types now resolve, is reported.
- `stale-config-entry` (info): an `ignoreUnused`, `dynamicPrefixes` or `untranslated` `ignore` entry that matches nothing.
- `cjk-latin-spacing`, `key-case` and `namespace-size` (off): spacing between CJK and Latin text per locale (`words` by default), key casing (i18next suffixes are no part of the key), and oversized namespaces.
