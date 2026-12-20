---
"@typedintl/core": patch
"@typedintl/cli": patch
---

Configs that extend others are safer to combine. `extendConfig` and the CLI's `extends` drop keys named `__proto__`, `constructor` and `prototype`: before, a JSON config's `"__proto__": { "customRules": ... }` set fields that validation never saw.

A base from a package (an `extends` that is no `./` or `../` path, and any file that base extends) can no longer set `customRules`, the module `typedintl check` imports and runs, unless the config being loaded sets the new `allowPackageCustomRules: true`. Only that config can set it, not a base. Extending a package's config then runs none of its code. Bases named by path are unchanged.
