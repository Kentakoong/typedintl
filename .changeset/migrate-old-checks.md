---
"@typedintl/cli": patch
---

`typedintl migrate --to namespaces` replaces 0.3's check (`as const satisfies LocaleShape<typeof en>`) wherever a language file writes it on its words: on a `const` the file exports, as that `const`'s type or in a statement of its own, inside `defineMessages()`, under another name of `LocaleShape` or through `import * as`, and next to a `satisfies TranslationOf<…>` an earlier run wrote. The `en` import only the old check read goes with it. A check of a part of the words (`LocaleShape<typeof en>["cart"]`) is listed by file and line, as any other use of `LocaleShape` left in a language file is.
