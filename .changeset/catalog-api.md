---
"@typedintl/core": minor
"@typedintl/cli": minor
---

`@typedintl/cli` exports `loadCatalogs` and `readIcu`. `loadCatalogs({ cwd, workspace })` reads a project's catalogs, or every package's in a workspace, as one message per key and locale, with its file and position. `readIcu(message)` returns an ICU message's AST, arguments (with their formatting), params, tags and visible text.

A TypeScript config takes `customRules`: rules of your own that `typedintl check` calls with every message (locale, key, namespace, text, AST, arguments, the default locale's message), with a `scope/name` ID, a default severity, `locales` and `keys` filters, and an `allow` map from key to the reason it is allowed. Set them in `rules` and `overrides` like a built-in rule. A rule that throws is an error finding on that message. A `rules` entry naming a `scope/name` no custom rule declares is a config error.

A rule with options takes `[severity, options]` in `rules`. New rules, none of them an error by default:

- `untranslated` (warning): a translation equal to the default locale's text, from two words up; options `allow`, `keys`, `minWords`.
- `hand-formatted-value` (warning): a range of two dates joined by a dash, a currency sign or unit typed beside an amount, a literal date, time or grouped number.
- `space-joined-translations` (warning): two translations joined with a typed space (`t(a) + " " + t(b)`, a template, `join(" ")`, JSX), only in a project with a locale written without spaces.
- `suppression-without-reason` and `stale-suppression` (warning): write `// typedintl-ignore-next-line -- reason`; a comment that silences nothing is reported.
- `stale-config-entry` (warning): an `ignoreUnused`, `dynamicPrefixes`, `untranslated` key or custom-rule `allow` entry that matches nothing.
- `cjk-latin-spacing`, `key-case`, `namespace-size` and `pure-catalog-module` (off): spacing between CJK and Latin text per locale, key casing, oversized namespaces, and catalog modules that hold more than data.

`@typedintl/core` adds the rule IDs and the custom-rule types (`CustomCheckRule`, `CheckMessage`, `CheckFinding`) to its config types. `ParamFreeKeyOf<typeof ns, "section">` gives the param-free keys under one section, relative to it.
