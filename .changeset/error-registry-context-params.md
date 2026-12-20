---
"@typedintl/core": minor
"@typedintl/cli": minor
---

Error registries can declare context params: `defineErrors({ ..., context: { productName: p.string() } })`. The client fills them in, from `createErrorClient(registry, { context })` or `bindErrors(registry, { context })` (an object, or a function read on every message), and a server never sends them. Every message, title, action, generic message and support text may use them, typed by their declared types, and a server can't override them. To keep a vendored server registry as it is, wrap it: `defineErrors({ name, version, domains: [], extends: [serverErrors], codes: {}, context: { ... } })`. A context the option does not give (a param missing or of the wrong type, or a function that throws) is reported as an `invalid-context` issue through `onIssue`, and a message that uses it falls back to the title or generic copy instead of showing a raw `{placeholder}`. `typedintl check` checks them like code params, and the registry JSON (`typedintl/errors-registry@1`) gains an optional `context` field. They are not part of the contract hash, and `contract diff` lists their changes as `client` changes, outside the version bump check, so a client registry that wraps a server's keeps its name, version and hash.

`CreateErrorClientOptions<R>` is now a type alias (the base options plus `context`) instead of an interface: an interface that extended it for a generic registry extends `ErrorClientBaseOptions<R>` instead.

New exports from `@typedintl/core/errors`: the types `ContextRecord`, `ContextDefsOf`, `ContextNameOf`, `ContextInputOf`, `HasContext`, `MergedContext`, `ErrorContextOption`, `ErrorContextOptions` and `ErrorClientBaseOptions`.
