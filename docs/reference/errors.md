# `typedintl/errors`

Turn raw API errors (RFC 9457 problem details, GraphQL, gRPC-Web and Connect, tRPC, or your own `{ code }` bodies) into translated messages, field errors and toast-ready values. The resolver is pure and never throws. Guide: [API errors](../integrations/api-errors.md), which also explains the message-key convention and how resolution works.

APIs you own can declare their errors in a typed registry instead: see [Error contract](#error-contract) below and the [error contract guide](../guides/error-contract.md).

```ts
import {
  createErrorResolver,
  structuredCodeAdapter,
  rfc9457Adapter,
  createRfc9457Adapter,
  graphqlAdapter,
  grpcWebAdapter,
  trpcZodAdapter,
  bytes,
  money,
  type ErrorResolver,
  type ErrorWireAdapter,
  type VerifyErrorMessages,
} from "typedintl/errors";
```

## `createErrorResolver(options)`

```typescript
function createErrorResolver(options: CreateErrorResolverOptions): ErrorResolver;
```

Adapters are tried in order and the first non-empty normalized error wins. Unknown shapes resolve to `{ code: "unknown", message: "" }`, or to `<namespace>.unknown` when that key is translated.

| Option               | Type                                                                                          | Default    | Description                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `intl`               | `IntlInstance`                                                                                | required   | Instance used to translate messages and read the active locale. Resolution follows `intl.getLocale()` at call time.                      |
| `adapters`           | `readonly ErrorWireAdapter[]`                                                                 | required   | Wire adapters, tried in order. Put specific shapes first and `structuredCodeAdapter` last.                                               |
| `namespace`          | `string`                                                                                      | `"errors"` | Catalog namespace holding error messages. `""` for none.                                                                                 |
| `allowServerMessage` | `boolean`                                                                                     | `false`    | Fall back to the server-supplied message when no translation matches. Keep it off unless the server is trusted to localize and sanitize. |
| `onIssue`            | `(issue: ErrorResolverIssue) => void`                                                         | none       | Diagnostics: `missing-param`, `missing-translation` (the `unknown` fallback was used) and `unrecognized-error`.                          |
| `paramFormatters`    | `Record<string, (value, locale, params) => unknown>`                                          | none       | Per-param formatters applied before interpolation, keyed by param name.                                                                  |
| `contextParams`      | `Record<string, unknown> \| (error: NormalizedError) => Record<string, unknown> \| undefined` | none       | Extra params merged over wire params.                                                                                                    |

```ts
import { createIntl } from "typedintl";
import { createErrorResolver, structuredCodeAdapter } from "typedintl/errors";

const en = {
  errors: {
    unknown: "Something went wrong.",
    auth: { expired: "Your session expired {minutes} minutes ago." },
    http: { "404": "Not found." },
  },
} as const;

const resolver = createErrorResolver({
  intl: createIntl({ defaultLocale: "en", locales: { en } }),
  adapters: [structuredCodeAdapter],
});

resolver.resolve({ code: "auth.expired", params: { minutes: 5 } }).message; // "Your session expired 5 minutes ago."
resolver.resolve({ status: 404 }).key; // "errors.http.404"
```

### `ErrorResolver`

| Method               | Returns                                                                                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolve(raw)`       | `ResolvedError`: `{ message, code, key, status?, requestId?, supportId?, fields }`. `code` is `"unknown"` when none was found; `key` is the catalog key that produced `message` (`""` for server messages or no match). |
| `resolveFields(raw)` | `readonly ResolvedFieldError[]`: `{ path, dotPath, bracketPath, label?, code?, message, key }`. `label` comes from the catalog's `fields.<path>` entry.                                                                 |
| `toToastError(raw)`  | `ToastError`: `resolve()` without `fields`; for a validation failure the first field's message, code and key, plus `field`.                                                                                             |

## Wire adapters

| Adapter                             | Recognizes                                                                                                                                 |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `rfc9457Adapter`                    | RFC 9457 `application/problem+json` (`type`, `title`, `status`, `detail`, `invalid-params`); extension members become params.              |
| `createRfc9457Adapter({ typeMap })` | The same, with `typeMap: Record<string, string>` pinning exact problem `type` URIs to codes (checked first).                               |
| `graphqlAdapter`                    | `{ errors: [{ message, extensions: { code, params, fields, status } }] }`.                                                                 |
| `grpcWebAdapter`                    | gRPC-Web and Connect errors with `ErrorInfo`, `RequestInfo` and `BadRequest.FieldViolation` details.                                       |
| `trpcZodAdapter`                    | tRPC client errors and Zod, Valibot or Standard Schema `issues`.                                                                           |
| `structuredCodeAdapter`             | `{ code, domain?, params?, fields?, status?, message?, requestId?, supportId? }`. Also accepts a body with only `status`, so list it last. |

A custom adapter is an object `{ name?, parse(rawError: unknown): NormalizedError | undefined }`. `parse` gets the raw, untrusted value and must validate it; return `undefined` so the next adapter can try.

### `NormalizedError`

| Field               | Type                              | Description                                          |
| ------------------- | --------------------------------- | ---------------------------------------------------- |
| `code`              | `string`                          | Machine-readable code, e.g. `"auth.expired"`.        |
| `domain`            | `string`                          | Scopes the code, e.g. `"auth"`.                      |
| `status`            | `number`                          | HTTP status; used for `http.<status>` fallback keys. |
| `params`            | `Record<string, unknown>`         | Interpolation params.                                |
| `fields`            | `readonly NormalizedFieldError[]` | Field errors: `{ path, code?, message?, params? }`.  |
| `serverMessage`     | `string`                          | Raw message, used only with `allowServerMessage`.    |
| `requestId`         | `string`                          | Request correlation id.                              |
| `supportId`         | `string`                          | Support reference id to show to end users.           |
| `retryable`         | `boolean`                         | Wire `retryable`, if any (RFC 9457 adapter).         |
| `retryAfterSeconds` | `number`                          | Wire `retryAfter`, if any (RFC 9457 adapter).        |
| `instance`          | `string`                          | Problem `instance`, if any.                          |
| `detail`            | `string`                          | Problem `detail`, if any.                            |

## Param formatters

`ParamFormatterFn = (value: unknown, locale: string, params: Record<string, unknown>) => unknown`. Each returns its input unchanged when it cannot format it.

| Formatter      | Input                                                                                 | Output (en)                                    |
| -------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `bytes`        | A byte count (number or numeric string).                                              | `1536` becomes "1.5 kB"                        |
| `money`        | Minor units with a sibling `currency` param, or `{ minorUnits \| amount, currency }`. | `1999` + `USD` becomes "$19.99"                |
| `plainDate`    | `YYYY-MM-DD`, `Date` or epoch, anchored at UTC so it never shifts a day.              | "Jan 31, 2026"                                 |
| `datetime`     | A date and time in the system time zone.                                              | "Jan 31, 2026, 3:30 PM" (varies with the zone) |
| `duration`     | Seconds, or an `Intl.DurationFormat` object (plain seconds without support).          | A localized duration                           |
| `list`         | An iterable.                                                                          | "a, b, and c"                                  |
| `currencyName` | An ISO 4217 code.                                                                     | `USD` becomes "US Dollar"                      |

```ts
import { createIntl } from "typedintl";
import { bytes, createErrorResolver, structuredCodeAdapter } from "typedintl/errors";

const en = {
  errors: { unknown: "?", upload: { too_large: "Files over {limit} are not allowed." } },
} as const;
const resolver = createErrorResolver({
  intl: createIntl({ defaultLocale: "en", locales: { en } }),
  adapters: [structuredCodeAdapter],
  paramFormatters: { limit: bytes },
});
resolver.resolve({ code: "upload.too_large", params: { limit: 1_572_864 } }).message; // "Files over 1.5 MB are not allowed."
```

## `VerifyErrorMessages<TCatalog, TMessages, TNamespace?, TSyntaxId?>`

A compile-time check that the catalog translates every error code in `TMessages` and that each message only uses placeholders from its contract. It resolves to `true` or to the list of problems.

```ts
import type { VerifyErrorMessages } from "typedintl/errors";

const en = {
  errors: { auth: { expired: "Your session expired {minutes} minutes ago." }, unknown: "Oops." },
} as const;

const covered: VerifyErrorMessages<typeof en, { "auth.expired": { minutes: number } }> = true;
```

Placeholders are read with the registered syntax (or the fourth type argument, e.g. `"icu"`). To run the same check in CI against plain JSON catalogs, see [API errors](../integrations/api-errors.md#check-that-the-catalog-covers-every-code).

## Error contract

A registry of every code an API returns, shared by server, client and catalog. Guide: [Error contract](../guides/error-contract.md).

```ts
import {
  defineErrors,
  p,
  validationCodes,
  createProblems,
  createErrorClient,
  bindErrors,
  errorMessages,
  problemSerializer,
  ProblemError,
  validateRegistry,
  toRegistryJson,
  type CodeOf,
  type ParamsOf,
  type MessageArgsOf,
  type Problem,
} from "typedintl/errors";
```

### `defineErrors(registry, options?)`

```typescript
function defineErrors<const R extends RegistryInput>(
  registry: R & ValidateRegistry<R>,
  options?: { readonly validate?: false },
): DefinedRegistry<R>;
```

Returns the registry with `extends` presets and the transport codes (`network.offline`, `network.timeout`, `network.aborted`, `response.invalid`, `internal.unexpected`) merged in. At the offending code, these are type errors: the code pattern (lowercase segments that start with a letter, 2 to 4 of them), the declared domain, reserved segments, retired reuse, a missing `status`, a `surface` outside `surfaces` and a `p.object()` param outside a list. In development (`process.env.NODE_ENV` is not `"production"`), the whole registry, including the no-prefix rule, is validated at runtime and an invalid one throws a `TypeError`. `validate: false` skips that. Production builds drop the validator, and a browser without a bundler skips it, because there is no `process`. Call `assertValidRegistry(registry)` to validate explicitly.

| Field        | Type                                         | Default                                  | Description                                                                                             |
| ------------ | -------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `name`       | `string`                                     | required                                 | Contract id, sent as `Typedintl-Contract: <name>@<version>`; matches `^[A-Za-z0-9@][A-Za-z0-9@._/-]*$`. |
| `version`    | `string`                                     | required                                 | Semver of the contract.                                                                                 |
| `domains`    | `(string \| { id, owner?, description? })[]` | required                                 | First segments codes may use.                                                                           |
| `codes`      | `Record<code, CodeDef>`                      | required                                 | See below.                                                                                              |
| `typeBase`   | `string`                                     | `"urn:typedintl:"` (in `createProblems`) | Problem `type` is `typeBase + code`; an absolute URI.                                                   |
| `surfaces`   | `string[]`                                   | `["toast", "field", "form", "screen"]`   | Closed set of surfaces.                                                                                 |
| `enums`      | `Record<name, string[]>`                     | `{}`                                     | Values of `p.enum(name)` params.                                                                        |
| `extends`    | `ErrorRegistry[]`                            | `[]`                                     | Presets to merge, e.g. `[validationCodes]`.                                                             |
| `retired`    | `{ code, since?, reason? }[]`                | `[]`                                     | Codes that can never be defined again.                                                                  |
| `extensions` | `Record<string, unknown>`                    | none                                     | Vendor fields, passed through.                                                                          |

`CodeDef`: `status` (required unless `origin: "client"`), `surface` (`"toast"`), `origin` (`"server"`), `retryable` (`false`), `safeDetails` (`false`), `params` (`{}`), `title`, `description`, `since`, `visibility` (`"public" | "internal"`) and `deprecated: { since?, replacedBy?, reason? }`.

### `p`

`p.integer()`, `p.number()`, `p.string()`, `p.boolean()`, `p.datetime()`, `p.date()`, `p.durationSeconds()`, `p.money()`, `p.bytes()`, `p.currency()`, `p.enum(name)`, `p.list(of)` and `p.object(fields)` (list items only). Each returns plain data plus an `.optional()` modifier; params are required by default. JSON registries write the same data: `{ "type": "integer" }`, `{ "type": "enum", "enum": "unit", "optional": true }`. The wire encoding of every type is in the [guide](../guides/error-contract.md#param-types).

### `validationCodes`

Preset registry: `validation.failed` (form), `validation.required`, `validation.min { min }`, `validation.max { max }`, `validation.min_length { min, unit? }`, `validation.max_length { max, unit? }`, `validation.length { length, unit? }`, `validation.one_of { values }`, `validation.format { format }`, `validation.type { expected }` (all 422, origin `both`), plus `request.malformed` (400), `request.not_found` (404) and `request.body_too_large { limit? }` (413). `unit` is the enum `length_unit: ["characters", "items"]`.

### `TRANSPORT_CODES`

The transport codes `defineErrors` merges into every registry (`network.offline`, `network.timeout`, `network.aborted`, `response.invalid`, `internal.unexpected`), as plain data. Their messages are optional: they fall back to `generic.*`.

### Type utilities

| Type                                  | Resolves to                                                                                                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CodeOf<R>`                           | Every code, including presets and transport codes.                                                                                                            |
| `ParamsOf<R, C>`                      | Decoded params: JSON-native, required keys required, enums widened with unknown strings.                                                                      |
| `ParamsInputOf<R, C>`                 | Params a server passes: strict enum values, `DateTimeString \| Date` for `datetime`, `PlainDateString` for `date`, `CurrencyCode` (uppercase) for `currency`. |
| `MessageArgsOf<R, C>`                 | What the message sees: required params only; numbers stay numbers, booleans `"true" \| "false"`, the rest strings.                                            |
| `FieldCodeOf<R>`                      | Codes whose surface is `"field"`.                                                                                                                             |
| `SurfaceOf<R, C?>`, `OriginOf<R, C?>` | The declared surface (`"toast"`) and origin (`"server"`).                                                                                                     |
| `ServerCodeOf<R>`                     | Codes a server may send (origin `"server"` or `"both"`): what `problem()` and `field()` accept.                                                               |
| `HasRequiredParams<R, C>`             | `true` when code `C` has a required param.                                                                                                                    |
| `ServerProblemOf<R>`                  | The problems `problem()` creates, a union narrowed by `code`.                                                                                                 |
| `FieldProblemOf<R>`                   | The field problems `field()` creates; the type of `options.fields`.                                                                                           |
| `ExcessErrorKeys<R, T>`               | Keys of catalog section `T` that registry `R` does not know (stale or misspelled).                                                                            |

### `validateRegistry(input)`, `assertValidRegistry(input)`

`validateRegistry` returns `{ path, message }[]` for an untrusted registry object (JSON): shape, the `name` pattern, an absolute-URI `typeBase`, naming, declared domains, reserved segments, the no-prefix rule, retired reuse, param types, enum references, statuses and surfaces. `assertValidRegistry` throws a `TypeError` listing them. The JSON Schema is exported as `typedintl/schema/errors-registry-1.json` (`$id` `https://typedintl.dev/schema/errors-registry-1.json`).

### `toRegistryJson(registry, { public? })`

The canonical projection (sorted keys, defaults filled in, domains as objects, transport codes included). `public: true` strips `description`, domain `owner`, `extensions` and `visibility: "internal"` codes. The CLI's `typedintl gen errors --lang json` writes it, and `--lang ts` wraps it in `defineErrors({...} as const)`.

### `createProblems(registry, options?)`

| Option           | Type                                                                   | Default                                 | Description                                                                                                                                                                                                      |
| ---------------- | ---------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typeBase`       | `string`                                                               | `registry.typeBase ?? "urn:typedintl:"` | Problem `type` prefix.                                                                                                                                                                                           |
| `requestId`      | `() => string \| undefined`                                            | none                                    | Current request id; `internal.unexpected` gets a generated `req_…` when none.                                                                                                                                    |
| `localize`       | `i18n` or `(code, params, locale) => { title?, detail? } \| undefined` | none                                    | Opt-in server localization of `title` / `detail`. An i18n object from `defineI18n({ errors: bindErrors(registry) })` renders `errors.<code>.title` / `.message` in the request locale (else its default locale). |
| `onInternal`     | `(error, requestId) => void`                                           | none                                    | Receives the cause of every `internal.unexpected` and, in development, a `TypeError` naming dropped undeclared params. A throwing `onInternal` is ignored.                                                       |
| `contractHeader` | `boolean`                                                              | `true`                                  | Send `Typedintl-Contract`.                                                                                                                                                                                       |
| `validateParams` | `boolean`                                                              | `true`                                  | Check params against their declared types in `toBody`; a mismatch (negative `bytes`, fractional `amountMinor`, `NaN`, `bigint`) becomes `internal.unexpected`.                                                   |

| Method                                 | Returns                                                                                                                                                                                                                                                     |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `problem(code, params?, options?)`     | `ProblemError` to throw. `params` is required iff the code has required params, and a code without params takes none; only declared params are sent. `options`: `detail`, `retryAfter` (a non-negative integer), `cause`, `fields` (`FieldProblemOf<R>[]`). |
| `field(path, code, params?)`           | An `errors[]` entry; `code` must have surface `"field"`.                                                                                                                                                                                                    |
| `validation(issuesOrFields, options?)` | `validation.failed` with `errors[]` from Standard Schema issues or field problems.                                                                                                                                                                          |
| `toBody(error, { locale? })`           | `{ status, headers, body }`. Never throws; unknown errors and problems that cannot be encoded become `internal.unexpected`. `Content-Language` is sent only for a well-formed language tag.                                                                 |
| `toResponse(error, { locale? })`       | A Web `Response` with `application/problem+json`. Never throws.                                                                                                                                                                                             |
| `isProblem(error)`                     | `true` for a `ProblemError` with a code of this registry; narrows to `ProblemError<ServerProblemOf<R>>`.                                                                                                                                                    |

`problemHandler(problems, { locale? })` from `typedintl/server/hono` is the Hono `onError` handler: `problems.toResponse(error)` with the locale from `c.var.locale`, and Hono `HTTPException` 400/404/413 mapped to the `request.*` preset codes. It carries `Vary` (merged), `Set-Cookie` (appended) and `Content-Language` (unless the problem set its own) over from `c.res`. Hono returns the `onError` response as is when one handler matched, so without this a localized error could be cached for every language.

For cross-origin clients, send `Access-Control-Expose-Headers: Typedintl-Contract`. Browsers hide that header from cross-origin scripts otherwise, and the client cannot report `contract-skew`.

### `createErrorClient(registry, options)`

| Option      | Type                                | Default                                   | Description                                                                                 |
| ----------- | ----------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| `intl`      | `{ t, getLocale, has? }`            | required                                  | A typed instance is checked for a complete `errors` section.                                |
| `adapters`  | `readonly ErrorWireAdapter[]`       | `[rfc9457Adapter, structuredCodeAdapter]` | Wire decoding.                                                                              |
| `namespace` | `string`                            | `"errors"`                                | Catalog section of the error messages.                                                      |
| `timeZone`  | `string`                            | the viewer's                              | Time zone for `datetime` params.                                                            |
| `supportId` | `(problem) => string \| undefined`  | request id, else a generated `c_…` ref    | Id shown in `supportText`.                                                                  |
| `onIssue`   | `(issue: ErrorClientIssue) => void` | none                                      | `unknown-code`, `invalid-params`, `unknown-enum-value`, `contract-skew`, `missing-message`. |

| Member                                          | Description                                                                                                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parse(input)`                                  | `Promise<Problem<R>>` from a `Response`, thrown fetch error, `ProblemError` or parsed body.                                                                                                                   |
| `from(input)`                                   | Synchronous `parse` for parsed bodies and errors.                                                                                                                                                             |
| `is(problem, code)`                             | Narrows to the known problem with `code` (typed `params`).                                                                                                                                                    |
| `message(problem)`                              | Localized, never empty (problems and field problems).                                                                                                                                                         |
| `present(problem)`                              | `{ surface \| "silent", title?, message, action?, retryable, retryAfterSeconds?, supportText?, fields }`.                                                                                                     |
| `toFormErrors(problem, { fieldMap?, fields? })` | `ApiErrorPayload` for the form helpers; codes and JSON params stay untranslated.                                                                                                                              |
| `throwIfProblem(response)`                      | Returns an ok response, else throws `ProblemError` holding the decoded problem.                                                                                                                               |
| `t(key, params?)`                               | Registry-aware translator for the form helpers (`formatFieldError(error, errors.t)`). For a code or `<namespace>.<code>.message`, `params` is typed as `ParamsOf<R, C>`. Other keys pass through to `intl.t`. |
| `t.dynamic(key, params?)`                       | The same translator without compile-time checks, for keys only known at runtime.                                                                                                                              |

Only problems the client decoded are trusted. `message`, `present` and `toFormErrors` decode any other object first, including bodies shaped like decoded problems.

`Problem<R>` is `KnownProblem<R> | DegradedProblem<R> | UnknownProblem<R>`, each with `status?`, `requestId?`, `supportId?`, `retryable`, `retryAfterSeconds?`, `detail?` (only for `safeDetails` codes below 500) and `fields`.

### `bindErrors(registry, options?)`

Returns an `ErrorBinding` for [`defineI18n({ errors })`](typedintl.md#definei18noptions): the registry plus the `createErrorClient` options other than `intl`. `defineI18n` checks `messages.errors` (or `options.namespace`) against the registry, and its result gets `errors` (a client bound to `intl`), `forLocale(locale).errors` and, from `typedintl/providers/react`, [`useErrorClient()`](react.md#useerrorclient). The client code is only bundled by apps that call it.

### `errorMessages(registry, syntax?)`

```typescript
function errorMessages<R extends ErrorRegistry, S extends string = RegisteredSyntax>(
  registry: R,
  syntax?: S | { readonly id: S },
): <const T extends ErrorCatalogBase>(messages: T & CheckErrorMessages<R, T, S>) => T;
```

A curried identity function that checks one locale's `errors` catalog section against the registry. Use it for every locale. It checks that:

- every code has a `message` (transport codes are optional)
- placeholders are declared, required and used as their type allows
- `title` and `action` are param-free
- every enum label, `generic.{client,server,network}` and `support` exist
- no key is unknown to the registry (`ExcessErrorKeys`); `fields.*` is free

A string `syntax` id must name a loaded syntax, so `"icu"` needs `import "typedintl/syntax/icu"`; otherwise pass the adapter. `ErrorCatalogIssues<R, T, S>` is the union of problems without the excess-key check. `CatalogHasErrorMessages<I, R>` applies that check to an intl instance.

### `ProblemError`, `problemSerializer`

`ProblemError<P>` extends `Error` with `problem: P` (a server problem `{ code, params, fields, detail?, retryAfter? }`, or a decoded `Problem` on the client). `problemSerializer` is `{ key: "typedintl/problem", test, toJSON, fromJSON, toSerializable, fromSerializable }` for SSR transports such as TanStack Start's `createSerializationAdapter`.

- `toJSON` / `toSerializable` send a wire document. For a problem from `problems.problem()`, that is the sanitized document `toBody` sends. For a problem an error client decoded, it is the decoded fields. For any other `ProblemError`, it is `internal.unexpected`.
- `fromJSON` / `fromSerializable` return a `ProblemError` that holds the document as untrusted data. `errorClient.from(error)` decodes it through the registry again.

### `mapIssueToCode(issue, isCode?)`

The Zod / Valibot issue to registry code table shared by `problems.validation()` and `createZodV4ErrorMap({ registry })` in `typedintl/forms`.

## Related

- [Error contract guide](../guides/error-contract.md): authoring, backend, frontend, forms, sharing, versioning
- [`typedintl/forms`](forms.md): the same codes for form validation
- [Message-key convention](../integrations/api-errors.md#message-key-convention): the order of candidate keys
