---
"@typedintl/core": minor
---

`@typedintl/core/testing` adds `createTypedTranslationMock<TCatalog, TSyntaxId, TRich>(options)`: the echo mock, typed as the catalog's `TranslationFn`. It stands where a component's real translator goes (a `vi.mock(import(...))` factory, a prop), and a test that calls it with a key, a param or a tag the catalog lacks does not compile. Every mock now answers `list`, `map` and `match` too. A new `values: "echo"` option writes a call's values after its key, `key(name=value, …)`, so a test can read which values a component passed.
