# `typedintl/errors`

Turn raw API errors (RFC 9457 problem details, GraphQL, gRPC-Web and Connect, tRPC, or your own `{ code }` bodies) into translated messages, field errors and toast-ready values. The resolver is pure and never throws. Guide: [API errors](../integrations/api-errors.md), which also explains the message-key convention and how resolution works.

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

| Field           | Type                              | Description                                          |
| --------------- | --------------------------------- | ---------------------------------------------------- |
| `code`          | `string`                          | Machine-readable code, e.g. `"auth.expired"`.        |
| `domain`        | `string`                          | Scopes the code, e.g. `"auth"`.                      |
| `status`        | `number`                          | HTTP status; used for `http.<status>` fallback keys. |
| `params`        | `Record<string, unknown>`         | Interpolation params.                                |
| `fields`        | `readonly NormalizedFieldError[]` | Field errors: `{ path, code?, message?, params? }`.  |
| `serverMessage` | `string`                          | Raw message, used only with `allowServerMessage`.    |
| `requestId`     | `string`                          | Request correlation id.                              |
| `supportId`     | `string`                          | Support reference id to show to end users.           |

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

## Related

- [`typedintl/forms`](forms.md): the same codes for form validation
- [Message-key convention](../integrations/api-errors.md#message-key-convention): the order of candidate keys
