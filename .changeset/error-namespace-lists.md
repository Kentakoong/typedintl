---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Error messages can be spread over several namespaces: `bindErrors(registry, { namespace: [errors, errorWords] })` (and `createErrorClient`) reads each key (a code's message, title or action, an enum label, the generic copy, the support text) from the first namespace that has it. `defineI18n({ errors })` checks that the namespaces together hold every code, and `errorMessages(registry, syntax, { part: true })` checks one part where it is written: what it holds fits the registry, but it need not hold everything. `useErrorClient` waits for every namespace in the list.

In the config, `errors.namespace` takes a list too, and `errors` takes a list of `{ registry, namespace }` for a project that renders the errors of several APIs. `typedintl check` checks every registry against its namespaces, reports a message missing from all of them under the first, warns about a key a later namespace repeats (it is never shown), and treats a namespace shared by two registries as orphaned only where neither knows a key. `--render-errors` renders every registry.

New exports from `@typedintl/core/errors`: `ErrorNamespace`, `ErrorNamespaces`, `ErrorMessagesOptions` and `CheckErrorMessagePart` (types), and from `@typedintl/core` the config types `ErrorsConfig` and `ErrorsConfigEntry`.
