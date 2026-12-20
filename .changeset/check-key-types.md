---
"@typedintl/cli": minor
"@typedintl/core": minor
---

`typedintl check` now follows a key built from variables by reading the TypeScript type of the variables. `t(feature.titleKey)`, ``t(`${messageKey}.title`)`` and ``t(`status.${status}`)`` mark every key their types give as used and check each against the catalog, so those keys no longer need a `dynamicPrefixes` entry: a real app kept 38 of them across 6 configs. Unions, template literal types, `keyof typeof` a const object, indexed access, constrained generics and function return types are followed, with the project's own `typescript` (5, 6 or 7) and tsconfig. The compiler is loaded only when a file has such a key (about 0.3 s on a 2,000-file project where 200 files have one; nothing otherwise).

Nothing in a config has to change, and `dynamicPrefixes` works as before. What can newly fail: a key the type of a variable allows and the catalog lacks is `undefined-key`, an error, where it was not checked before. Two rules are new, both info: `unused-dynamic-key` for a key under a template (`status.archived` under `` `status.${status}` ``) that the types never give, and `redundant-dynamic-prefix` for a `dynamicPrefixes` entry the check no longer needs. A plain `string`, or a variable that can be any key, is still `dynamic-key`. `keyTypes: false` or `--no-key-types` turns the types off, and `tsconfig` names the tsconfig to read.
