---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Error registries can declare context params: `defineErrors({ ..., context: { productName: p.string() } })`. The client fills them in, from `createErrorClient(registry, { context })` or `bindErrors(registry, { context })` (an object, or a function read on every message), and a server never sends them. Every message, title, action, generic message and support text may use them, typed by their declared types, and a server can't override them. To keep a vendored server registry as it is, wrap it: `defineErrors({ name, version, domains: [], extends: [serverErrors], codes: {}, context: { ... } })`. `typedintl check` checks them like code params, `contract diff` classifies their changes, and the registry JSON (`typedintl/errors-registry@1`) gains an optional `context` field. A registry without context params writes the same JSON and hash as before.

New exports from `@typedintl/core/errors`: the types `ContextRecord`, `ContextDefsOf`, `ContextNameOf`, `ContextInputOf`, `HasContext`, `MergedContext`, `ErrorContextOption`, `ErrorContextOptions` and `ErrorClientBaseOptions`.
