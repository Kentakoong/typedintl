---
"@typedintl/core": minor
---

**Check any route that returns whole facts: `errorFacts(...)` now includes a code's `x-*` vendor fields, so such a route sends them to the browser.** Pick the fields to send, or generate the registry with `--public`, which leaves vendor fields out.

**Breaking for types: for a union of codes (after `isKnownCode`, for example), `extensions` is now one type with what any of those codes may hold, code-list fields included.** Checking `facts.code` no longer narrows it: `if (f?.code === "team.denied") { const effect: "refused" | undefined = f.extensions.sessionEffect; }` compiled on 0.10.0 and now fails with TS2322 when another code has a different `sessionEffect`. Fix: read it from the narrowed code, `errorFacts(apiErrors, f.code)?.extensions.sessionEffect`, which is exact. One type per code failed with TS2590 on a registry of 1,000 codes. Nothing changes at run time.

`errorFacts(registry, code).extensions` now holds the code's own `x-*` vendor fields under their names (`extensions["x-acme"]`), as Go's and Python's `Meta` do. Before, it read only the code-list fields, so it was `{}` for a registry with other vendor fields. The values are typed from the registry: exact for one code, and one type with what any of them may hold for a `string` or a union of codes. The code-list fields are still given by their own names, and a code with an `x-code-list` field now has it under that name too. A legacy number kept in a vendor field is found in one line, `Object.keys(apiErrors.codes).find((code) => errorFacts(apiErrors, code)?.extensions["x-acme"]?.legacyCode === legacy)`.
