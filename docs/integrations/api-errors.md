# API errors

This guide shows how to turn the errors your backend returns, whichever protocol it speaks, into translated messages and field errors. Pick the adapters for your backend, keep one `errors` namespace in your catalog, and call `resolve` where you display errors. For form libraries see [Forms](forms.md).

`typedintl/errors` turns whatever an API sends back into a translated message, an error code and a list of field errors, in the active locale. It is a pure function over your typedintl instance: no state, no I/O, and it never throws.

```ts
import { createIntl } from "typedintl";
import { createErrorResolver, structuredCodeAdapter } from "typedintl/errors";

const en = {
  errors: {
    unknown: "Something went wrong.",
    auth: { expired: "Your session expired {minutes} minutes ago." },
  },
} as const;

const intl = createIntl({ defaultLocale: "en", locales: { en } });
const resolver = createErrorResolver({ intl, adapters: [structuredCodeAdapter] });

const { message, code, key } = resolver.resolve({ code: "auth.expired", params: { minutes: 5 } });
// message: "Your session expired 5 minutes ago.", code: "auth.expired", key: "errors.auth.expired"
```

## Which adapter for which backend

| Your backend                                    | Adapter                     | Error code lives in                |
| ----------------------------------------------- | --------------------------- | ---------------------------------- |
| REST with `application/problem+json` (RFC 9457) | `rfc9457Adapter`            | `code` member or the `type` URI    |
| REST with your own `{ code, params }` body      | `structuredCodeAdapter`     | `code`                             |
| GraphQL                                         | `graphqlAdapter`            | `errors[0].extensions.code`        |
| tRPC (with or without Zod)                      | `trpcZodAdapter`            | `data.appCode`, else the tRPC code |
| gRPC-Web or Connect                             | `grpcWebAdapter`            | `ErrorInfo.reason`                 |
| Something else                                  | your own `ErrorWireAdapter` | whatever you extract               |

Several backends in one app are fine: pass all adapters, most specific first, `structuredCodeAdapter` last.

### The message-key convention at a glance

Whatever the protocol, the resolver turns an error into a code and looks it up under `errors.` in the catalog. Define the keys once and every backend uses them:

| Backend sends                                     | Code             | Catalog key tried first        |
| ------------------------------------------------- | ---------------- | ------------------------------ |
| `{ "code": "auth.expired" }`                      | `auth.expired`   | `errors.auth.expired`          |
| RFC 9457 `type: ".../errors/not-found"`           | `not_found`      | `errors.not_found`             |
| GraphQL `extensions: { code: "AUTH_EXPIRED" }`    | `AUTH_EXPIRED`   | `errors.AUTH_EXPIRED`          |
| tRPC `data: { appCode: "billing.out_of_credit" }` | as sent          | `errors.billing.out_of_credit` |
| gRPC `ErrorInfo.reason: "QUOTA_EXCEEDED"`         | `QUOTA_EXCEEDED` | `errors.QUOTA_EXCEEDED`        |
| Only an HTTP status (404)                         | none             | `errors.http.404`              |
| Field error with code `too_small`                 | `too_small`      | `errors.validation.too_small`  |
| Nothing recognized                                | `unknown`        | `errors.unknown`               |

Agree on codes with the backend team (dotted lowercase works best because it nests naturally), put the params the message needs in the payload, and let the catalog own all wording. The full lookup order is [below](#message-key-convention).

### Examples per protocol

Each adapter reads the raw value your client library gives you. Pass the error object itself, there is nothing to unwrap.

```ts
import { createIntl } from "typedintl";
import {
  createErrorResolver,
  graphqlAdapter,
  grpcWebAdapter,
  rfc9457Adapter,
  structuredCodeAdapter,
  trpcZodAdapter,
} from "typedintl/errors";

const en = {
  errors: {
    unknown: "Something went wrong.",
    auth: { expired: "Your session expired." },
    billing: { out_of_credit: "You need {price} more credit." },
    QUOTA_EXCEEDED: "You hit your plan limit.",
    AUTH_EXPIRED: "Please sign in again.",
    http: { "404": "Not found." },
    validation: { failed: "Please fix the highlighted fields.", too_small: "Too short." },
  },
} as const;

const resolver = createErrorResolver({
  intl: createIntl({ defaultLocale: "en", locales: { en } }),
  adapters: [rfc9457Adapter, graphqlAdapter, grpcWebAdapter, trpcZodAdapter, structuredCodeAdapter],
});

// REST: await response.json() of an `application/problem+json` response.
resolver.resolve({ type: "about:blank", status: 404, title: "Not Found" }).message; // "Not found."

// GraphQL: the parsed response body, or an Apollo/urql error carrying `graphQLErrors`.
resolver.resolve({
  errors: [{ message: "expired", extensions: { code: "AUTH_EXPIRED" } }],
}).message; // "Please sign in again."

// tRPC: the `TRPCClientError` (its `data` is read), or `error.shape` on the server.
resolver.resolve({ data: { appCode: "auth.expired", httpStatus: 401 }, message: "UNAUTHORIZED" })
  .message; // "Your session expired."

// tRPC input validation: Zod issues arrive under `data.zodError` or `data.issues`.
resolver.resolve({
  data: { code: "BAD_REQUEST", issues: [{ path: ["name"], code: "too_small", minimum: 3 }] },
}).fields[0]?.message; // "Too short."

// gRPC-Web / Connect: an error with a numeric `code` and `details`.
resolver.resolve({
  code: 8,
  rawMessage: "quota",
  details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "QUOTA_EXCEEDED" }],
}).message; // "You hit your plan limit."

// Anything else: unknown fails safe.
resolver.resolve(new Error("network down")).key; // "errors.unknown"
```

#### tRPC: return the Zod issues

tRPC's default error formatter puts `zodError: error.flatten()` in `data`. `flatten()` keeps only the message strings, not the issue codes. Every field then resolves through `errors.validation.default` (or `errors.unknown`, often "Invalid value.") instead of your `errors.validation.too_small` message. Return the issues from your `errorFormatter`, so `trpcZodAdapter` gets the codes and params:

```ts
import { initTRPC } from "@trpc/server";
import { ZodError } from "zod";

export const t = initTRPC.create({
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        // Codes and params (`too_small`, `minimum`) survive; flatten() would keep only messages.
        issues: error.cause instanceof ZodError ? error.cause.issues : undefined,
      },
    };
  },
});
```

Use the resolver at the edge of your data layer, for example in a TanStack Query `onError`, an Apollo `onError` link, a tRPC `onError` handler or a `catch` around `fetch`, and keep raw server text out of the UI. `allowServerMessage` is off by default so a backend never leaks untranslated or untrusted text.

## How resolution works

1. **Normalize.** Each adapter in `adapters` is tried in order. The first one that recognizes the input and produces something (a code, a status, a server message or field errors) wins. An adapter that throws is skipped. If none match but the input has a string `message`, that becomes the server message.
2. **Build params.** Wire params, then any `contextParams`, are merged, then `paramFormatters` run. Values keep their wire types: `{ orderId: "1234567" }` renders as `1234567`, not `1,234,567`. Where a number is required, canonical numeric strings (`"5"`, `"-12"`, `"3.5"`, not `"007"` or `"1e3"`) are accepted: ICU `plural`, `selectordinal` and `number` arguments, and the `bytes`, `money` and `duration` formatters.
3. **Find a message.** Candidate keys under the `errors` namespace are tried from most specific to least (table below). A candidate is used only if the key exists and every `{placeholder}` in it has a param. A candidate with a missing param is skipped and reported through `onIssue`. When nothing matches, the instance's `onMissing` is called once: for the first key that exists but lacked params, with `reason: "missing-params"`; otherwise for the code's natural key, the code under the namespace (`errors.AUTH_EXPIRED` for `{ code: "AUTH_EXPIRED" }`, `errors.validation.min` for a field error with code `min`).
4. **Fall back.** If `allowServerMessage` is on, the server's message is used. Otherwise `errors.unknown`. If that is missing too, the message is `""` and `key` is `""`.

## Message-key convention

All keys live under the namespace `errors` (change it with `namespace`, use `""` for none). For an error with `code`, an optional `domain` and an optional HTTP `status`, the resolver tries these keys, in order, and uses the first that translates:

| Order | Key (under `errors.`)                     | Example for `code: "auth.expired"`, `status: 401`                                          |
| ----- | ----------------------------------------- | ------------------------------------------------------------------------------------------ |
| 1     | `<domain>.<code>`                         | only when the adapter supplied a `domain`                                                  |
| 2     | `<domainRoot>.<code>`                     | only when the domain root differs                                                          |
| 3     | `<code>` with `:` and `/` turned into `.` | `auth.expired`                                                                             |
| 4     | `<first>.<rest joined by _>`              | `auth.expired`                                                                             |
| 5     | all segments joined by `.`                | `auth.expired`                                                                             |
| 6     | `<domain>.default`                        | `auth.default`: the first segment of a multi-segment code is the domain when none is given |
| 7     | `<domainRoot>.default`                    |                                                                                            |
| 8     | `http.<status>`                           | `http.401`                                                                                 |
| last  | `unknown`                                 | `errors.unknown`                                                                           |

Code segments are split on `.`, `:`, `/` and `_`. Lookups are tried as written and then lowercased.

```ts
import { createIntl } from "typedintl";
import { createErrorResolver, structuredCodeAdapter } from "typedintl/errors";

const en = {
  errors: {
    unknown: "Something went wrong.",
    auth: { expired: "Session expired.", default: "Authentication failed." },
    http: { "404": "Not found.", "500": "Server error." },
    not_found: "Resource not found.",
  },
} as const;
const resolver = createErrorResolver({
  intl: createIntl({ defaultLocale: "en", locales: { en } }),
  adapters: [structuredCodeAdapter],
});

resolver.resolve({ code: "auth.expired" }).key; // "errors.auth.expired"
resolver.resolve({ code: "auth.locked", status: 401 }).key; // "errors.auth.default"
resolver.resolve({ status: 404 }).key; // "errors.http.404"
resolver.resolve({ code: "weird.thing" }).key; // "errors.unknown"
resolver.resolve(42).code; // "unknown"
```

### Field errors

Each field error is resolved with the domain `validation`, so the keys are `errors.validation.<code>` (then the other candidates above, ending with `errors.validation.default` and `errors.unknown`). A form-level validation failure uses the code `validation.failed`, which every adapter below produces when it finds field errors without a more specific code.

Field **labels** come from a root-level `fields` object in your catalog (note: not under `errors`): `fields.email` or `fields.items.name` (array indices are dropped from the label path). When a label exists, `{field}` and `{label}` are available as params in the field's message.

```ts
import { createIntl } from "typedintl";
import { createErrorResolver, rfc9457Adapter, structuredCodeAdapter } from "typedintl/errors";

const en = {
  errors: {
    unknown: "Something went wrong.",
    validation: {
      failed: "Please fix the highlighted fields.",
      too_small: "{field} must be at least {minimum} characters.",
      invalid_email: "Enter a valid email address.",
    },
  },
  fields: { email: "Email", password: "Password" },
} as const;

const resolver = createErrorResolver({
  intl: createIntl({ defaultLocale: "en", locales: { en } }),
  // structuredCodeAdapter reads plain `{ code, fields }` objects, like the toast example below.
  adapters: [rfc9457Adapter, structuredCodeAdapter],
});

const resolved = resolver.resolve({
  type: "about:blank",
  status: 422,
  title: "Invalid",
  "invalid-params": [
    { name: "email", code: "invalid_email" },
    { name: "password", code: "too_small", params: { minimum: 8 } },
  ],
});

resolved.message; // "Please fix the highlighted fields."
resolved.fields.map((field) => [field.dotPath, field.message]);
// [["email", "Enter a valid email address."], ["password", "Password must be at least 8 characters."]]

resolver.toToastError({ code: "validation.failed", fields: { email: { code: "invalid_email" } } })
  .message;
// "Enter a valid email address." (toasts surface the first field of a validation failure)
```

A `ResolvedFieldError` has `path` (segments), `dotPath` (`items.0.name`), `bracketPath` (`items[0].name`), `label`, `code`, `message` and `key`.

## Wire adapters

Pass the adapters your backends speak. Order matters: put the most specific shapes first, and `structuredCodeAdapter` last because it also accepts bodies that have only a `status`.

| Adapter                                                | Recognizes                                                                                                                                        | Code comes from                                                                                                                                                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rfc9457Adapter` / `createRfc9457Adapter({ typeMap })` | RFC 9457 `application/problem+json`: `type`, `title`, `status`, `detail`, `invalid-params`                                                        | `code` member, else derived from the `type` URI (`.../errors/not-found` gives `not_found`; `urn:` URIs are split on `:`), with `typeMap` checked first; `validation.failed` when only field errors exist |
| `graphqlAdapter`                                       | `{ errors: [{ message, extensions: { code, params, fields, status } }] }`                                                                         | `errors[0].extensions.code`                                                                                                                                                                              |
| `grpcWebAdapter`                                       | gRPC-Web and Connect errors with `code` (0 to 16), `details`, `metadata` or `rawMessage`: `ErrorInfo`, `RequestInfo`, `BadRequest.FieldViolation` | `ErrorInfo.reason`; `validation.failed` for `INVALID_ARGUMENT` with field violations; status is mapped to HTTP (`NOT_FOUND` gives 404)                                                                   |
| `trpcZodAdapter`                                       | tRPC client errors and Zod, Valibot or Standard Schema `issues` arrays                                                                            | `data.appCode`, else `validation.failed` for validation issues, else the tRPC code                                                                                                                       |
| `structuredCodeAdapter`                                | `{ code, domain?, params?, fields?, status?, message?, requestId?, supportId? }`                                                                  | `code`                                                                                                                                                                                                   |

Details:

- RFC 9457 extension members (anything that is not a standard member) become params, so `{ type, balance: 30 }` makes `{balance}` available. Request and support ids are surfaced as `requestId` and `supportId` on the result.
- `createRfc9457Adapter({ typeMap: { "https://api.example.com/probs/out-of-credit": "billing.out_of_credit" } })` pins a problem type to a code. `type` URIs longer than 2048 characters are ignored.
- `fields` payloads can be arrays (`[{ path | field | name, code, message | reason, params }]`) or records (`{ "items[0].name": "message" | { code, message, params } }`). Paths are parsed with `parseFieldPath`, which rejects unsafe segments such as `__proto__`.
- Unknown input falls through every adapter and ends up as `errors.unknown`.

Write your own adapter by implementing `ErrorWireAdapter`: an object with `parse(rawError)` that returns a `NormalizedError` or `undefined`. `parse` receives the raw, untrusted value as `unknown`, so it must check the shape itself; an adapter typed for a narrower input (`ErrorWireAdapter<LegacyError>`) is rejected by `createErrorResolver`.

```ts
import type { ErrorWireAdapter } from "typedintl/errors";

interface LegacyError {
  err_no: number;
  err_msg: string;
}

export const legacyAdapter: ErrorWireAdapter = {
  name: "legacy",
  parse(raw) {
    if (typeof raw !== "object" || raw === null || !("err_no" in raw)) return undefined;
    const { err_no: errNo, err_msg: errMsg } = raw as Partial<LegacyError>;
    if (typeof errNo !== "number") return undefined;
    return { code: `legacy.${errNo}`, serverMessage: errMsg };
  },
};
```

## Options

| Option               | Default    | Purpose                                                                                                               |
| -------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------- |
| `intl`               | required   | The typedintl instance used for translating and for the active locale.                                                |
| `adapters`           | required   | Wire adapters, tried in order.                                                                                        |
| `namespace`          | `"errors"` | Catalog namespace for messages. `""` for none.                                                                        |
| `allowServerMessage` | `false`    | Show the server's message when nothing translates. Keep it off unless the server is trusted to localize and sanitize. |
| `onIssue`            | none       | Diagnostics: `missing-param`, `missing-translation` (the `unknown` fallback was used) and `unrecognized-error`.       |
| `paramFormatters`    | none       | `{ [param]: (value, locale, params) => unknown }` applied before interpolation.                                       |
| `contextParams`      | none       | Extra params merged over wire params: an object, or `(error) => params`.                                              |

### Formatting params

Error params arrive as JSON. Use `paramFormatters` to format them for the locale. The package ships `bytes`, `money`, `plainDate`, `datetime`, `duration`, `list` and `currencyName`:

```ts
import { createIntl } from "typedintl";
import { bytes, createErrorResolver, money, structuredCodeAdapter } from "typedintl/errors";

const en = {
  errors: {
    unknown: "Something went wrong.",
    upload: { too_large: "Files over {limit} are not allowed." },
    billing: { out_of_credit: "You need {price} more." },
  },
} as const;

const resolver = createErrorResolver({
  intl: createIntl({ defaultLocale: "en", locales: { en } }),
  adapters: [structuredCodeAdapter],
  paramFormatters: { limit: bytes, price: money },
  onIssue: (issue) => {
    if (issue.kind === "missing-translation") console.warn(`No translation for ${issue.code}`);
  },
});

resolver.resolve({ code: "upload.too_large", params: { limit: 1_572_864 } }).message; // "Files over 1.5 MB are not allowed."
resolver.resolve({ code: "billing.out_of_credit", params: { price: 1999, currency: "USD" } })
  .message; // "You need $19.99 more."
```

`money` takes minor units (cents) and reads the currency from a sibling `currency` param or from `{ amount, currency }`. `plainDate` anchors `YYYY-MM-DD` strings at UTC so they never shift a day.

## Check that the catalog covers every code

`VerifyErrorMessages<Catalog, Contract>` is a compile-time check. Declare the codes your API can return and the params each carries. The type is `true` when the catalog translates every code and uses only the declared placeholders, and otherwise lists the problems.

```ts
import type { VerifyErrorMessages } from "typedintl/errors";

const en = {
  errors: {
    auth: { expired: "Session expired {minutes} minutes ago." },
    upload: { too_large: "File over {limit} is not allowed." },
  },
} as const;

type ApiErrors = {
  "auth.expired": { minutes: number };
  "upload.too_large": { limit: number };
};

export const covered: VerifyErrorMessages<typeof en, ApiErrors> = true;

// Remove a message or add a placeholder the contract does not declare and the assignment fails with
// 'Type "Missing translation for error code \"auth.expired\"" ...' or 'Invalid placeholder ...'.
type Broken = VerifyErrorMessages<typeof en, ApiErrors & { "billing.failed": undefined }>;
// @ts-expect-error "billing.failed" has no translation
export const broken: Broken = true;
```

A contract value of `undefined` means "no params". Use a prefix other than `errors` with the third type parameter (`VerifyErrorMessages<C, M, "problems">`).

Placeholders are read with your message syntax: the fourth type parameter, which defaults to the syntax registered through `Register` (else `"simple"`). Pass it explicitly when nothing is registered, so an ICU plural yields its `count` argument instead of a bogus placeholder:

```ts
import type { VerifyErrorMessages } from "typedintl/errors";
import type {} from "typedintl/syntax/icu";

const en = {
  errors: { cart: { full: "{count, plural, one {# item} other {# items}} is the limit." } },
} as const;

export const icuCovered: VerifyErrorMessages<
  typeof en,
  { "cart.full": { count: number } },
  "errors",
  "icu"
> = true;
```

Syntaxes without type-level param inference only check that each code is translated. To run the same check in CI against plain JSON, use `typedintl check` (see [CLI](../reference/cli.md)).

## The `ErrorResolver` interface

| Method               | Returns                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `resolve(raw)`       | `{ message, code, key, status?, requestId?, supportId?, fields }`. `code` is `"unknown"` when none was found.                            |
| `resolveFields(raw)` | Only the resolved field errors.                                                                                                          |
| `toToastError(raw)`  | `resolve()` without `fields`. For a `validation.failed` error it surfaces the first field's message, code and key, and includes `field`. |

For forms, see [Forms](forms.md).
