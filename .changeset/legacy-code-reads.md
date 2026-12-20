---
"@typedintl/core": minor
---

`@typedintl/core/errors` exports `codeFromLegacyNumber(registry, n)` and `codeListField(registry, code, field)`, which read what the conversion keeps in `extensions["x-code-list"]` (a legacy number to its code; `sessionEffect`, the original `origin` and any other kept field of a code), typed from a registry defined `as const` such as the `--gen ts` module, plus the types `LegacyNumberCode`, `CodeListFieldName`, `CodeListFieldValue` and `RegistryWithExtensions`. `defineErrors` keeps the literal type of `extensions`.
