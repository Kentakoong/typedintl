---
"@typedintl/core": minor
---

Hardening of field paths, locale detection, errors and forms against hostile input:

- Field paths: a run of unclosed brackets (`"[".repeat(100_000)`) no longer takes seconds to parse. Paths longer than 1,024 characters or with more than 64 segments are rejected (`[]`), like unsafe ones. Quotes around a bracket segment are removed (`a["b"]` is `["a", "b"]`), and a segment that is `__proto__`, `constructor` or `prototype` once unquoted, or that still contains `.`, `[`, `]` or a quote, rejects the whole path (`a["__proto__"]` and `["__proto__.polluted"]` used to get through).

  Breaking: such paths now map to no field (`[]`). Migration: keep field names under 1,024 characters and 64 segments, and rename any field named `__proto__`, `constructor` or `prototype`.

- `canonicalizeLocale` (and the server's locale detection) rejects tags longer than 64 characters before canonicalizing or caching them.
- Error contract: `money` params carry only `amountMinor` and `currency`, both when the server encodes them and when the client decodes them. With `validateParams: false`, a declared param whose value does not match its type after conversion is dropped instead of sent. Request and support ids from the wire must be 1 to 128 letters, digits, `_`, `.`, `:`, `/` or `-`, and `retryAfter` is rounded up and capped at `Number.MAX_SAFE_INTEGER`. An enum value the registry does not know renders through `_other`; without an `_other` label the message falls back to the code's title or the generic copy instead of showing the raw value. The client generates a support id only when the wire carries none.

  Breaking: extra `money` fields, ids outside that alphabet and mismatched params are dropped, and an unknown enum value no longer shows as written. Migration: send `money` as `{ amountMinor, currency }`, keep ids to that alphabet, and add an `_other` label to enums that may receive new values.

- RFC 9457 and tRPC adapters skip an own `__proto__` key of parsed JSON; Zod and Valibot issue codes are looked up by own keys only.
- `createErrorResolver` no longer drops a translation when a param value contains braces (`{ name: "{x}" }`), and probes each candidate key once. Its docs now say the wire picks the catalog key, and point untrusted APIs to `createErrorClient`.
- Forms: a Standard Schema failure with an empty `issues` list is a form-level `<prefix>.invalid` error in `typedResolver` (it used to pass with empty values). Valibot's `received` (the user's input) is no longer copied into error params. A resolved field error whose `key` is empty (the server's own text) counts as untranslated, so `untranslated: "hide"` hides it. Params nested more than 64 levels deep encode as `null` instead of overflowing the stack.

  Breaking: an empty `issues` list now fails validation. Migration: add a `<prefix>.invalid` message to the catalog, and return `{ value }` rather than an empty `issues` list for a valid result.

- `tiError(code, params)` against the registered catalog infers the key, so a call no longer types the params of every key (about 538k instantiations on an 8.2k-key catalog, now a fraction of that).
