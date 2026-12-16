---
"@typedintl/core": minor
---

Runtime and React fixes: validated lazy-load locales, fewer re-renders and faster lookups.

- `preloadLocale`, `loadNamespace` and `defineI18n`'s `preload` reject a locale outside `locales` before calling the loader, so a request value such as `../../etc/x` never reaches it. Unknown locales no longer leave catalog or request entries behind, and a settled request no longer stays in the in-flight map.
- A lazy load notifies subscribers once per fallback chain instead of once per locale: `fr-CA -> fr -> en` re-rendered a React tree three times.
- React: `t.scope(namespace)` keeps its identity across renders until `t` changes, and `useNow()` returns one `Date` for a numeric provider `now`.
- `createTranslationMock` formats fixtures as `t` does: values replace a `msg()` descriptor's params, `{ name }` placeholders fill, nested tags render their children first, `t("")` is `""` and `has("")` is `false`, a key that repeats the namespace is read under it, and `scope(ns)` returns the same mock each time. The new `syntax` and `locale` options format ICU fixtures (`syntax: icuSyntax`). Tag scanning is linear.
- `<T msg params>` and `t(descriptor, params)` replace the descriptor's params as a whole; the docs now say so.
- Faster lookups: a nested key is walked once per catalog (a 4-segment key went from ~90 ns to ~30 ns), scoped `t.has` reuses the joined key, and `t.match` gets 1.3-2x faster with less code. `createIntlFormatters` memoizes merged options per options object and each currency's fraction digits (`number(v, options)` ~790 ns to ~270 ns, `money(v, "USD")` ~3.1 µs to ~280 ns). Glob loads index their entries.
- `messagesOf`: `toString` and `valueOf` read `undefined`, so `${m.title}` throws instead of printing `"title.toString"`.
- `defineI18n`'s `ready()` negotiates `navigator.languages` without bundling `@typedintl/core/server`, by the same rules, saving ~0.5 KB gzip; `icuSyntax` is marked pure, so importing only `parseICU` drops the evaluator.

Breaking: `preloadLocale`, `loadNamespace` and `defineI18n`'s `preload` reject a locale outside `locales`. Migration: pass only configured locales (validate request input first, for example with `resolveLocale`).

Breaking: `${m.title}` on a `messagesOf` entry throws. Migration: call the entry (`m.title()`) to get its text.
