---
"@typedintl/core": patch
"@typedintl/cli": patch
---

Configs that extend others are safer to combine. `extendConfig` and the CLI's `extends` drop keys named `__proto__`, `constructor` and `prototype`: before, a JSON config's `"__proto__": { "customRules": ... }` set fields that validation never saw.

A base from a package (an `extends` that is no `./` or `../` path, a path into `node_modules`, also through a symlink, and any file such a base extends) can no longer name a module for typedintl to import: `customRules`, which `typedintl check` runs, an `errors` registry, which `check` and `gen` import when it is a script, and an `extends` of a `.ts`, `.mjs` or other script config, which is imported to be read. The CLI refuses such a base and says to name the module in your own config. Extending a package's JSON config then runs none of its code; a package's `.ts` or `.mjs` base runs only when your own config names it in `extends`. Bases named by a relative path are unchanged.
