---
"typedintl": minor
"@typedintl/cli": minor
---

Typed error contract: one registry of API error codes shared by server, client and catalog. Everything is additive; `createErrorResolver` and the wire adapters keep working.

typedintl:

- `typedintl/errors`: `defineErrors` and the `p` param builders (13 param types, each with one JSON wire encoding; params required unless `.optional()`), the `validationCodes` preset, transport codes merged into every registry, and the type utilities `CodeOf`, `ParamsOf`, `ParamsInputOf`, `MessageArgsOf`, `FieldCodeOf`, `SurfaceOf` and `OriginOf`. Code naming is checked at the type level and the whole registry (including the no-prefix rule) at runtime outside production; `validateRegistry` and `toRegistryJson` work on JSON registries. The JSON Schema ships as `typedintl/schema/errors-registry-1.json`.
- `createProblems(registry)`: typed `problem()` / `field()` / `validation()` and `toBody()` / `toResponse()` rendering RFC 9457 plus `code`, `params`, `errors`, `requestId`, `retryable` and `retryAfter`. Unknown errors become `internal.unexpected` without leaking; params are checked against their declared types.
- `createErrorClient(registry, { intl })`: decodes responses and thrown errors into `known | degraded | unknown` problems, renders them through a catalog checked once with `errorMessages(registry)`, and provides `present()`, `toFormErrors()` (re-translates on locale change through `errorClient.t`) and `throwIfProblem()`. `problemSerializer` restores `ProblemError` across SSR boundaries. `bindErrors(registry, options?)` passes the registry to `defineI18n({ errors })`, which binds the client to the instance (`i18n.errors`, `forLocale(locale).errors`, React `useErrorClient()`); `createProblems(registry, { localize: i18n })` localizes `title` / `detail` in the request locale.
- `NormalizedError` gains `retryable`, `retryAfterSeconds`, `instance` and `detail`, filled by the RFC 9457 adapter.
- `typedintl/forms`: `tiError(registry, code, params)`, `createZodV4ErrorMap({ registry })` mapping issues onto the same codes as `problems.validation()`, and `formatError` falls back to `<namespace>.<code>.message`.
- `typedintl/server/hono`: `problemHandler(problems)` for `app.onError`.

@typedintl/cli:

- `typedintl gen errors --lang ts|json --registry <file> [--out <file>] [--public]`: a `defineErrors({...} as const)` data module for JSON-first projects, or the canonical (optionally public) JSON projection. The registry is validated first.
- `typedintl check` with `errors: { registry }` in the config (a `.json` registry or a module exporting a `defineErrors` registry, imported with type stripping): the error namespace is matched against the registry instead of the source, so `errors.<code>.{message,title,action}`, `enums.*`, `generic.*` and `support` are no longer reported unused and `ignoreUnused: ["errors.*"]` can go. New rules: `error-message-missing`, `error-message-orphan`, `error-param-undeclared`, `error-param-optional-in-message`, `error-enum-label-missing` and `error-registry-invalid`. `typedintl/errors` exports `TRANSPORT_CODES`.

Error contract hardening:

- Only declared params are sent: `problem(code, user)` and `field()` no longer ship undeclared properties (list-of-object items keep only their declared fields); development reports the dropped names through `onInternal`. Params are checked against their declared types in every environment (`validateParams` now defaults to `true`), so a negative `bytes`, a fractional `amountMinor`, `NaN` or a `bigint` becomes `internal.unexpected`.
- `toBody()` / `toResponse()` never throw: unserializable bodies, unsendable statuses and throwing `requestId` / `localize` / `onInternal` callbacks fall back to `internal.unexpected`. `retryAfter` must be a non-negative integer (other values are dropped), and `Content-Language` is only sent for a well-formed language tag.
- Registry `name` must match `^[A-Za-z0-9@][A-Za-z0-9@._/-]*$` and `typeBase` must be an absolute URI (`validateRegistry`, the JSON Schema), and the contract header is skipped for a name that is not header-safe. `typedintl gen errors --lang ts` strips line terminators from generated comments.
- `problemSerializer` serializes the sanitized document `toBody` sends (or a decoded problem's fields, else `internal.unexpected`), never the raw server problem; restored errors are decoded again by the error client.
- The error client only trusts problems it decoded: bodies shaped like decoded problems are decoded again, and `message()` / `present()` / `toFormErrors()` decode raw objects instead of crashing on them.
- Types: codes without params take no params; `ProblemOptions.fields` is typed (`FieldProblemOf<R>`); `datetime` / `date` / `currency` inputs are `DateTimeString | Date`, `PlainDateString` and `CurrencyCode` (uppercase); `isProblem` narrows to `ProblemError<ServerProblemOf<R>>`; `errorClient.t` types params per code, with `t.dynamic` for runtime keys.
- `errorMessages` rejects keys the registry does not know (stale codes, typos; `ExcessErrorKeys`) and a string syntax id whose module is not loaded. Use it for every locale's errors catalog. `defineErrors` also reports a missing `status`, an unknown `surface`, a top-level `p.object()` and segments that do not start with a letter as type errors. Runtime registry validation stays development-only and tree-shaken from production builds; `defineErrors(registry, { validate: false })` opts out and `assertValidRegistry(registry)` validates explicitly.
- `typedintl/schema/*` is exported.
- `problemHandler` carries `Vary` (merged), `Set-Cookie` (appended) and `Content-Language` from `c.res` onto the problem response, which Hono returns unmerged when a single handler matched.
