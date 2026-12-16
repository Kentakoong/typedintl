---
"@typedintl/core": minor
---

An instance or translator over a wider catalog is assignable to one over a narrower catalog, also when the wider catalog is a type parameter. Shared code can now take any app's instance and use only the shared part, without a cast:

```ts
const sharedIntl = <C extends SharedCatalog>(
  intl: Pick<IntlInstance<C, Locale, "icu">, "getLocale" | "has" | "t">,
): Pick<IntlInstance<SharedCatalog, Locale, "icu">, "getLocale" | "has" | "t"> => intl;
```

`TranslationFn` is declared covariant (`out`) in its catalog. Assigning one translator to another now compares the two catalogs instead of every overload. On a 10,000-key, 12-locale catalog, assigning an app's instance to the shared catalog's costs 82,000 fewer instantiations (174k down to 92k). The reverse assignment (narrower to wider) and a catalog with other params at a shared key are still refused.

Breaking: translators over catalogs that are not subtypes of each other are no longer assignable to each other, even when their overloads happened to line up. Migration: type the target with the catalog it reads (or a catalog the source's catalog extends).
