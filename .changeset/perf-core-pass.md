---
"@typedintl/core": minor
---

Faster type-checking on large catalogs, smaller error bundles, and enum checks in `createProblems`.

- Key unions (`t()` keys, scopes, lists, maps, `t.has`, `t.match`, `messagesOf`, `tiError`, the errors catalog check) are built from the leaves up, levels that hold only strings add no list, map or scope paths, and alias bodies over the catalog are no longer re-instantiated on every call. One call on a 2,000-key catalog costs ~28k instantiations instead of ~43k (a descriptor call ~15k instead of ~31k); one scope with 30 calls, `t.has` and `t.match` on 25,000 keys ~222k instead of ~1.1M; the 900-code error registry program 1.31M instead of 1.93M.
- `createErrorClient` + `bindErrors` is ~150 B gzip smaller: the client no longer bundles the transport code table, shorter request ids and date helpers.

Breaking:

- `LeafPaths`, `ListPaths`, `ArrayMapPaths`, `MapPaths` and `ScopePaths` take only the catalog type: the `Prefix` and `Depth` type parameters are gone. `LeafPaths<typeof en>` is unchanged; drop any extra type arguments.
- A catalog key whose value type is `never` is now part of the key union (it used to be left out). Migration: remove such keys from the catalog type if `t()` should not accept them.
- `createProblems` refuses enum param values the registry does not declare, as the generated Go and Python runtimes do: with `validateParams` (the default) the problem renders as `internal.unexpected`, and with it off the value is dropped from `params`. It used to be sent, and the client fell back to the `_other` label or generic copy. Migration: declare every enum value the server sends in the registry.
