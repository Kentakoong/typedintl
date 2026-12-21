---
"@typedintl/core": minor
"@typedintl/cli": minor
---

A code in a `typedintl/errors-registry@1` registry may hold `x-*` vendor fields (`"x-acme": { "legacyCode": 4020 }`), passed through like the top-level `extensions`. They are left out of the contract hash and of the `--public` projection, `contract diff` reports a change to one as a patch, and generated Go and Python carry them in `Meta`. `import-registry --from code-list-v3` and `contract pull` now keep the code-list fields typedintl has no field for on each code's own `x-code-list`, instead of `extensions["x-code-list"].fields`; the contract hash is the same either way. A project vendored from a code list with such fields gets a `contract-drift` finding from `contract check` after upgrading, until the vendored copy moves them: run `typedintl contract pull` once. That pull keeps the version it derives for a code list (`1.0.0` stays `1.0.0`): a change to vendor fields alone never raises it, so `ContractVersion` and the `Typedintl-Contract` header stay the same. `codeListField` and `errorFacts` read a code's own `x-code-list` first and still read the older location, with the same literal types.
