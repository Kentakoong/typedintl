# Typed errors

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

## How resolution works

1. **Normalize.** Each adapter in `adapters` is tried in order. The first one that recognizes the input and produces something (a code, a status, a server message or field errors) wins. An adapter that throws is skipped. If none match but the input has a string `message`, that becomes the server message.
2. **Build params.** Wire params, then any `contextParams`, are merged, then `paramFormatters` run. Numeric strings that round-trip exactly (`"5"`, `"-12"`, `"3.5"`, not `"007"` or very long ids) become numbers so ICU `plural` and `number` arguments work. Booleans, dates and other strings are left as they are.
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
import { createErrorResolver, rfc9457Adapter } from "typedintl/errors";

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
  adapters: [rfc9457Adapter],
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

Syntaxes without type-level param inference only check that each code is translated. To run the same check in CI against plain JSON, use `typedintl check` (see [CLI](cli.md)).

## The `ErrorResolver` interface

| Method               | Returns                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `resolve(raw)`       | `{ message, code, key, status?, requestId?, supportId?, fields }`. `code` is `"unknown"` when none was found.                            |
| `resolveFields(raw)` | Only the resolved field errors.                                                                                                          |
| `toToastError(raw)`  | `resolve()` without `fields`. For a `validation.failed` error it surfaces the first field's message, code and key, and includes `field`. |

For forms, see [Forms](forms.md).
