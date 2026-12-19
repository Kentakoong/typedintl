---
"@typedintl/cli": patch
---

`typedintl migrate --to namespaces` replaces 0.3's check (`as const satisfies LocaleShape<typeof en>`) wherever a language file writes it: on a `const` the file exports, inside `defineMessages()`, under another name of `LocaleShape`, and next to a `satisfies TranslationOf<…>` an earlier run wrote. The `en` import only the old check read goes with it.
