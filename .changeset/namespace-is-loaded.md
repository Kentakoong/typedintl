---
"@typedintl/core": minor
---

`NamespaceSet.isLoaded(locale, namespaces)` (`createNamespaceSet` from `@typedintl/core/split`) answers whether a locale's namespaces have loaded already, whoever loaded them: a `preload`, `hydrateNamespaces` or a locale switch. It loads nothing and records nothing. Use it in code that keeps its own loading state, such as a lazy module's `ready()`, so it renders at once what typedintl already holds instead of a fallback until its own load resolves.

```ts
const ready = () => namespaces.isLoaded(i18n.intl.getLocale(), ["checkout"]);
```

`true` means the locale's own modules for those namespaces have merged. It is `false` while a load is in flight and after one failed, and it says nothing about a fallback locale that loads on demand. A name no module holds counts as loaded (a preload of it would load nothing), and an unsupported locale never is. Without `splitNamespaces` it is `true` only once a `preload` of the locale through the same set resolved.
