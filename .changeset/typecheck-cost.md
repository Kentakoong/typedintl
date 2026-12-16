---
"@typedintl/core": minor
---

Faster type-checking for apps and their tests.

- `createUseTranslationsMock` takes the hook's type from where the mock goes: a `vi.mock` factory's `useTranslations`, or an annotated variable. TypeScript no longer infers a catalog through the real hook's overloads at every factory, which was most of what typedintl cost a large app's test files. With no type arguments and no hook to read from, the type is `TranslationsHookMock<unknown>` as before. Explicit type arguments and the `intl` option keep the catalog-typed form. A place that is not a translations hook, such as `useLocale`, is still an error. `TranslationsHookShape` is the new constraint.
- `t("key")` calls try the string-key overload first, so they no longer fail the selector overload before they match. Error messages for a wrong key or wrong params read as before.
- ICU messages whose only arguments are plain `{name}` arguments get their params without the full message scan. That is about half of the messages with params in a large app. The types are the same.
- Key-union params no longer compare two tuple types on every call.

On a production app with 20,000 files, instantiations drop by 9 to 31% per app: −17% on the largest test-heavy app and −31% on a dashboard. On typedintl's 25,000-key type-cost test, a root call costs about 243 instantiations instead of 291. Selector calls cost a little more: after a string call, a selector call costs about 430 more instantiations, and each later one about 60 more. A translator used only through selectors now builds its key union once.
