---
"@typedintl/core": minor
---

Cheaper warm server requests with split namespaces (`@typedintl/core/split`).

- `NamespaceSet.preload()` returns `undefined` when the locale and every namespace have loaded already (the usual request on a warm server), and a promise only when something has to load. `await` works on both, and a route loader can return the result as it is (`loader: ({ context }) => context.namespaces.preload(locale, ["checkout"])`). Breaking for TypeScript code that calls `.then()` on the result: `await` it instead.
- A namespace set no longer copies every name into a growing `Set`: a module's namespace is checked with one mark per module of the locale, and the set keeps one list. On a 500-namespace catalog, a warm request (two route preloads, eight `t()` calls, `dehydrate()`) allocates 3.7 KB more than the eager app instead of 4.8 KB with 50 namespaces, and 5.6 KB instead of 13.2 KB with 140 (about 15% faster at 140). Preloading namespaces that the set already holds allocates nothing.
- A bundled default locale (`messages` given, not `lazyMessages()`) takes the same fast path: before, each of its preloads went through `i18n.preload()` and a promise per namespace.
- Request isolation: `dehydrate()` no longer adds every namespace that any request loaded during render (one list per `defineI18n` instance, kept for the life of the server), so one request's render-time loads stop showing up in other requests' pages. Pass the request's set to the provider instead, `<IntlProvider locale={locale} namespaces={set}>`: each `useTranslations(namespace)` records its namespace on that set, whether it loaded during this render or earlier, so the browser still loads what the server rendered with. `t()` outside `useTranslations` records nothing: preload its namespace with the route. New: `NamespaceSet.record(locale, namespace)` and the `IntlProvider` `namespaces` prop (`NamespaceRecorder`).
