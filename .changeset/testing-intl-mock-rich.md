---
"@typedintl/core": patch
---

`createUseTranslationsMock({ intl })` needs no type arguments to stand in for a React app's hook: it returns an `IntlTranslationsHookMock<Catalog, Syntax>`, typed by the instance's catalog and syntax and generic in the rich-text result, so it fits a hook whose `t` renders to `ReactNode` even when it is stored before it goes there (`const hooks = { en: createUseTranslationsMock({ intl }) }`). Called directly, its translators are plain ones. Naming all three type arguments still gives a `TranslationsHookMock<Catalog, Syntax, Rich>`.
