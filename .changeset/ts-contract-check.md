---
"@typedintl/core": minor
---

`createContractCheck(errors, onIssue)` checks the value of a `Typedintl-Contract` header for an app that reads responses itself (axios, a generated API client) and has no `Response` for `errors.parse()`. It is the check `parse` runs: a contract that differs from the client's registry is reported as `contract-skew`, and a missing header reports nothing. An app that uses neither the check nor the error client bundles none of it.

Behaviour change: `errors.parse(response)` and `throwIfProblem(response)` now report each differing contract once per client (or per `bindErrors` binding), not for every response that carries it. An empty header counts as a missing one, and whitespace around the value is ignored. A client or check reports at most 16 contracts, so a server that sends a different value with every response cannot grow its memory.
