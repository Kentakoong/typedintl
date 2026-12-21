---
"@typedintl/core": minor
"@typedintl/cli": minor
---

A registry module no longer loads the error client. `@typedintl/core/errors/registry` exports `defineErrors`, `p`, `validationCodes`, the code-list readers and the registry types without the error client, problem factory, resolver or validator; `@typedintl/core/errors` re-exports the same functions. `typedintl gen errors --lang ts` imports `defineErrors` from the new subpath. For a registry of about 1,100 codes, a startup bundle that cannot drop unused modules shrinks by about 16 KB gzip (52 KB minified), and the code a dev server or Node loads for the registry module drops from 169 KB to 33 KB.

`defineErrors` does no work when the module loads: it marks the object and builds `codes` (the transport codes and the `extends` merge), `enums`, `surfaces`, `domains` and `retired` the first time each is read. The registry looks the same to every reader (`registry.codes`, spread, JSON, `toRegistryJson`).

New: `errorFacts(registry, code)` answers `{ code, status, retryable, surface, origin, params, extensions }` synchronously, typed per code from a registry defined `as const`, or `undefined` for a code the registry does not list; `isKnownCode(registry, code)` narrows a string to the registry's codes. Both are in `@typedintl/core/errors/registry` and `@typedintl/core/errors`, with `codeFromLegacyNumber`, `codeListField` and `registry.enums`, so an app no longer builds its own maps from the registry at load. `extensions` holds the code-list fields kept for the code.

Behaviour change: the development-time validation of a registry (naming, domains, the no-prefix rule, retired reuse, param types, parents that define a code differently) no longer throws when `defineErrors` runs. It throws the first time an error client or problem factory is made from the registry (or a registry loaded for a client is checked, which `onIssue` reports as `registry-load-failed`), with the same message, and is dropped from production builds. `typedintl check`, `typedintl gen errors`, `validateRegistry` and `assertValidRegistry(registry)` report the same issues on demand, including parents that disagree. `validate: false` still skips the check.

Behaviour change: a generated TypeScript module imports from `@typedintl/core/errors/registry`; run `typedintl gen errors` again after upgrading, since `gen errors --check` and `contract check` report the old import as stale. A module that imports `defineErrors` from `@typedintl/core/errors` keeps working.
