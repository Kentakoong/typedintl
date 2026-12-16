---
"@typedintl/core": minor
---

A translator's syntax and rich-result type are part of its type. An ICU translator is no longer assignable to a simple one (`TranslationFn<C, "simple">`) or to one of a syntax no adapter has, and a React translator (rich results are `ReactNode`) is no longer assignable to a plain one, nor the reverse. Any translator is still assignable to one of the syntax `string`, and the catalog stays covariant.

A string key called without the params its message needs now names them:

```text
Argument of type '"greeting"' is not assignable to parameter of type '"greeting" & { readonly "typedintl: this message needs params": { readonly name: string | number; }; }'.
```

Type-checking cost is unchanged (the same instantiations per call on a 2,000-key and a 25,000-key catalog).

Breaking: code that assigned a translator to one typed with another syntax or rich-result type no longer compiles. Migration: type the target with the translator's own syntax (`TranslationFn<C, "icu">`) and, for a React translator, `ReactTranslationFn<C, S>`.
