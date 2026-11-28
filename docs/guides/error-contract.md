# Error contract

An error contract is one registry of every error code an API can return: its HTTP status, where the UI shows it, and typed params. The server throws problems from it, the client decodes and renders them from it, and the catalog is checked against it once. There is nothing to generate for TypeScript: the registry object is the type.

This guide covers authoring the registry, using it on the server and in the browser, forms, sharing it with other repos and languages, and the versioning rules. The API reference is in [Errors](../reference/errors.md#error-contract). For APIs you do not control, keep using [`createErrorResolver`](../integrations/api-errors.md).

## Authoring the registry

```ts title="contract/errors.ts"
import { defineErrors, p, validationCodes } from "typedintl/errors";

export const apiErrors = defineErrors({
  name: "example-api",
  version: "1.0.0",
  typeBase: "https://errors.example.com/",
  extends: [validationCodes],
  domains: ["auth", "credits"],
  enums: { plan: ["free", "pro"] },
  codes: {
    "auth.email_taken": {
      status: 409,
      surface: "field",
      params: { email: p.string() },
      title: "Email already registered",
    },
    "credits.insufficient": {
      status: 402,
      params: { required: p.integer(), balance: p.integer(), resetsAt: p.datetime().optional() },
    },
    "credits.plan_required": { status: 403, surface: "screen", params: { plan: p.enum("plan") } },
  },
});

export type ApiErrors = typeof apiErrors;
```

Each code has a `status` (an HTTP error status from 400 to 599, required unless `origin` is `"client"`), a `surface` (`toast`, `field`, `form` or `screen` by default; `toast` when omitted), an `origin` (`server`, `client` or `both`; `server` by default), `retryable`, `safeDetails` and `params`. Params are required unless you call `.optional()`.

`extends: [validationCodes]` adds the validation preset: `validation.{failed, required, min, max, min_length, max_length, length, one_of, format, type}` and `request.{malformed, not_found, body_too_large}`. The transport codes `network.offline`, `network.timeout`, `network.aborted`, `response.invalid` and `internal.unexpected` are always merged in.

### Naming rules

- Codes have 2 to 4 lowercase segments: `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$`.
- The first segment is a declared domain.
- No code is a prefix of another (`auth.email` and `auth.email.taken` cannot both exist), because messages nest by segment.
- `enums`, `generic`, `support` and `fields` are reserved first segments (they are catalog sections).
- A code listed in `retired` can never be defined again. Codes are never renamed: retire the old one and add a new one.

At the offending code, these are type errors: uppercase letters, a missing or undeclared domain, reserved segments, a segment that does not start with a letter, more than 4 segments, retired reuse, a missing `status`, a `surface` outside the registry's `surfaces`, and a `p.object()` param outside a list. Two rules are runtime only: the no-prefix rule, and characters outside `[a-z0-9_]` other than common punctuation. `defineErrors` validates the whole registry in development (`process.env.NODE_ENV` is not `"production"`) and throws a `TypeError` listing every issue. Production builds drop the validator, and so does a browser without a bundler (there is no `process`). Pass `defineErrors(registry, { validate: false })` to skip it. To validate anywhere else, in a test or at server start-up, call `assertValidRegistry(registry)`. `validateRegistry(json)` runs the same checks on a JSON registry.

The registry `name` is sent in the `Typedintl-Contract` header and written into generated code, so it must match `^[A-Za-z0-9@][A-Za-z0-9@._/-]*$` (for example `example-api` or `@acme/api`). `typeBase` must be an absolute URI, such as `https://errors.example.com/` or `urn:acme:errors:`.

### Param types

Every param type has exactly one JSON encoding. Decoded params stay JSON-native (no `Date` objects), so problems survive SSR, query caches and `postMessage`. Formatting happens only when a message renders.

| Builder               | Wire JSON                                     | Decoded TS                        | What the message sees                              |
| --------------------- | --------------------------------------------- | --------------------------------- | -------------------------------------------------- |
| `p.integer()`         | safe integer                                  | `number`                          | `number`: `{n}`, `{n, number}`, `plural`           |
| `p.number()`          | finite number                                 | `number`                          | `number`                                           |
| `p.string()`          | string                                        | `string`                          | `string`: `{s}`, `select`                          |
| `p.boolean()`         | `true` / `false`                              | `boolean`                         | `"true" \| "false"`: `select`                      |
| `p.enum("name")`      | one of the enum values                        | the values (plus unknown strings) | label from `errors.enums.<name>.<value>`           |
| `p.list(of)`          | array                                         | `readonly T[]`                    | `Intl.ListFormat` string                           |
| `p.object(fields)`    | object (only as a list item)                  | object                            | rendered through its first field inside a list     |
| `p.datetime()`        | RFC 3339 UTC, `"2026-09-30T16:59:59Z"`        | `DateTimeString`                  | date and time in the viewer's (or `timeZone`) zone |
| `p.date()`            | `"YYYY-MM-DD"`                                | `PlainDateString`                 | calendar date                                      |
| `p.durationSeconds()` | non-negative integer                          | `number`                          | localized duration                                 |
| `p.money()`           | `{ "amountMinor": 12345, "currency": "THB" }` | `Money`                           | localized amount                                   |
| `p.bytes()`           | non-negative integer                          | `number`                          | localized size (`1.5 kB`)                          |
| `p.currency()`        | ISO 4217 code                                 | `CurrencyCode`                    | localized currency name                            |

Formatted types (enum, list, datetime, date, duration, money, bytes, currency) reach ICU as finished strings, so write them as plain `{x}`, never `{x, number}` or `{x, date}`.

On the server, `datetime` takes a `Date` or a `DateTimeString`, `date` takes a `PlainDateString` and `currency` takes an uppercase `CurrencyCode`. Some values pass the types but break the contract: a negative `bytes` or `durationSeconds`, a fractional `amountMinor`, `NaN`, a `bigint`, an impossible date. `toBody` rejects those and sends `internal.unexpected`.

## Messages

`errorMessages(registry, syntax)` checks one locale's errors catalog where it is written. Use it for every locale, not only the default one:

```ts title="locales/en/errors.ts"
import { errorMessages } from "typedintl/errors";
import { icuSyntax } from "typedintl/syntax/icu";
import { apiErrors } from "../../contract/errors";

export const errors = errorMessages(
  apiErrors,
  icuSyntax,
)({
  auth: {
    email_taken: {
      message: "{email} is already registered.",
      title: "Email taken",
      action: "Sign in instead",
    },
  },
  credits: {
    insufficient: {
      message: "You need {required, plural, one {# credit} other {# credits}}; you have {balance}.",
    },
    plan_required: { message: "This needs the {plan} plan." },
  },
  validation: {
    failed: { message: "Some fields need attention." },
    required: { message: "Required." },
    min: { message: "Must be at least {min, number}." },
    max: { message: "Must be at most {max, number}." },
    min_length: {
      message: "Must be at least {min, plural, one {# character} other {# characters}}.",
    },
    max_length: {
      message: "Must be at most {max, plural, one {# character} other {# characters}}.",
    },
    length: { message: "Must be exactly {length} long." },
    one_of: { message: "Choose one of {values}." },
    format: { message: "Invalid {format}." },
    type: { message: "Expected {expected}." },
  },
  request: {
    malformed: { message: "The request was malformed." },
    not_found: { message: "Not found." },
    body_too_large: { message: "The request is too large." },
  },
  enums: {
    plan: { free: "Free", pro: "Pro", _other: "another" },
    length_unit: { characters: "characters", items: "items" },
  },
  generic: {
    client: "That didn't work. Check and try again.",
    server: "Something went wrong on our side.",
    network: "You appear to be offline.",
  },
  support: "Error ID: {id}",
});
```

The checker:

- requires a `message` for every code (transport codes are optional and fall back to `generic`)
- allows only declared, required params in messages
- checks how each placeholder is used against its param type
- keeps `title` and `action` param-free, because they render degraded problems
- requires every enum label, plus `generic.{client,server,network}` and `support`
- rejects keys the registry does not know: a stale code that was removed, a misspelled code or part (`messge`), an enum value that does not exist. `fields.*` is free for field labels.

Mistakes are type errors that name the key:

```txt
Property '"[typedintl] errors.credits.insufficient.message uses {resetsAt}: optional params cannot appear in messages"' is missing …
Property '"[typedintl] errors.checkout.price_changed.message uses {total} as a number or date but money params are pre-formatted strings: write {total}"' is missing …
Property '"[typedintl] errors.request.not_found.message is missing (code request.not_found)"' is missing …
Property '"[typedintl] errors.credits.gone.message is not in the contract (a stale or misspelled code, part or enum value)"' is missing …
```

Pass the syntax adapter (`icuSyntax`), or a syntax id whose module the program imports (`"icu"` after `import "typedintl/syntax/icu"`). The id of a syntax that is not loaded is a type error, because its placeholders could not be checked.

Write every locale's errors catalog with `errorMessages`, not as `LocaleShape<typeof en>`. `LocaleShape` only checks that the keys match. It accepts `{emial}` and keeps stale codes. `createErrorClient` and `defineI18n({ errors })` check the default catalog again. `typedintl check` checks every locale, JSON catalogs included.

## Backend

```ts title="server/problems.ts"
import { createProblems } from "typedintl/errors";
import { z } from "zod";
import { apiErrors } from "../contract/errors";

export const problems = createProblems(apiErrors, {
  requestId: () => crypto.randomUUID(),
  onInternal: (error, requestId) => {
    console.error(requestId, error);
  },
});

const signup = z.object({ email: z.email(), password: z.string().min(8) });

export async function handleSignup(request: Request): Promise<Response> {
  try {
    const result = signup.safeParse(await request.json());
    if (!result.success) throw problems.validation(result.error.issues);
    if (result.data.email === "taken@example.com") {
      // A conflict on one input is a field error: 422 with errors[], see below.
      throw problems.validation([
        problems.field("email", "auth.email_taken", { email: result.data.email }),
      ]);
    }
    return Response.json({ ok: true });
  } catch (error) {
    return problems.toResponse(error);
  }
}
```

- `problem(code, params, options?)` returns a throwable `ProblemError`. The params argument is required exactly when the code has required params, and each param is typed. A code without params takes none (`{}` or `undefined`). `options` takes `detail`, `retryAfter`, `cause` and `fields`, typed as the registry's field problems.
- Only declared params are sent. `problem("auth.email_taken", user)` sends `email`, never `user.passwordHash`, and list items keep only their declared fields. In development, `onInternal` gets a `TypeError` naming the params that were dropped.
- `field(path, code, params)` builds an `errors[]` entry for a code whose surface is `field`. `validation(input)` wraps Standard Schema issues (mapped through the same Zod table the client uses) or field problems in `validation.failed`.
- `toBody(error)` / `toResponse(error)` never throw. Unknown errors, problems from other registries, client-origin codes (a server never sends `network.*` or other `origin: "client"` codes; `problem()` and `field()` reject them at the type level) and problems that cannot be encoded become `internal.unexpected` (500) without leaking their message. A problem cannot be encoded when its params do not match their declared types (this catches `as any` and JavaScript callers), when its body is not serializable, or when a callback throws. `onInternal` receives the cause with the request id. It is called once for every 5xx response: `internal.unexpected` and any registered 5xx code you throw (it then receives the `ProblemError`, whose `cause` is the underlying error). The generated Go (`OnInternal`) and Python (`on_internal`) runtimes call their hook for the same responses. `validateParams: false` skips the param check.
- `isProblem(error)` narrows to the registry's problems: after `error.problem.code === "credits.plan"`, `error.problem.params` is typed.

The wire document is RFC 9457 plus a few members:

```json
{
  "type": "https://errors.example.com/validation.failed",
  "title": "Validation failed",
  "status": 422,
  "instance": "urn:example-api:request:req_01JD",
  "code": "validation.failed",
  "errors": [
    { "field": "email", "code": "auth.email_taken", "params": { "email": "taken@example.com" } }
  ],
  "requestId": "req_01JD",
  "retryable": false
}
```

A top-level problem (`problems.problem(code, params)`) has the same members, with its own `type`, `status`, `code` and `params` and no `errors`.

Headers:

- `Content-Type: application/problem+json`
- `Typedintl-Contract: example-api@1.0.0` (turn off with `contractHeader: false`)
- `Retry-After` when `retryAfter` is a non-negative integer (other values are dropped from the header and the body)

`detail` is sent only for codes with `safeDetails: true`, never for 5xx, and never empty: `detail: ""` is omitted. `title` is the registry's English developer title, or the code when the registry has none (an empty title counts as none). An optional param that is not set is omitted, and an optional list set to `[]` is sent as `[]`. The Go and Python generators (`gen errors --lang go|py`) follow the same rules, and a test renders the same problems in all three languages and compares the bodies, headers and `onInternal` calls.

Browsers hide non-safelisted headers from cross-origin scripts. If the client calls the API from another origin, expose the contract header so the client can report contract skew: `Access-Control-Expose-Headers: Typedintl-Contract`. With Hono, use `cors({ origin, exposeHeaders: ["Typedintl-Contract"] })`.

### Field-level conflicts

Report a conflict that belongs to one input, such as an email that is already registered or a username that is taken, as a field error inside a validation problem, not as a top-level `409`:

```ts title="server/conflicts.ts"
import { problems } from "./problems";

export function rejectTakenEmail(email: string): never {
  throw problems.validation([problems.field("email", "auth.email_taken", { email })]);
}
```

- **The form maps it to the field.** The response is `422 validation.failed` with `errors[]`, the same shape as a schema failure, so `errorClient.toFormErrors(problem)` and `applyApiErrorsRHF` (see [Forms](#forms)) put "taken@example.com is already registered." under the email input, next to the client-side checks. A top-level problem has no field: the form can only show it as a banner, away from the input the user has to change.
- **No duplicate banner.** `validation.failed` has the `form` surface and a generic message ("Some fields need attention."), and its field errors carry the specific copy. A form that shows field errors does not also need a banner, so the user sees the reason once, where it applies.
- **The code keeps its own status.** `auth.email_taken` can still declare `status: 409` and `surface: "field"` in the registry; the HTTP status of the response is the one of `validation.failed` (422), and the code inside `errors[]` stays typed with its params.

A top-level `409` is right when the conflict is about the resource or the request as a whole and no input can fix it: an edit based on a stale version (optimistic locking, `If-Match` failed), an order that was already paid, an idempotency key reused with a different body, or a state transition that is no longer allowed. Show those as a toast or a screen, not on a field.

### Localizing responses on the server

The server sends codes and params, and typedintl clients render them. For clients that do not use typedintl, set `localize` to fill `title` and `detail` in the request locale. Pass an i18n object created with an [`errors` binding](#with-definei18n): `title` and `detail` come from `errors.<code>.title` and `errors.<code>.message` in the request locale (the default locale when the request has none or an unsupported one), and the response gets `Content-Language`. A function `(code, params, locale) => ({ title, detail })` works too. `Content-Language` is sent only for a well-formed language tag, so a raw request value cannot inject headers.

With Hono, register the handler once. `problemHandler` reads the request locale that `i18nMiddleware` set:

```ts title="server/app.ts"
import { Hono } from "hono";
import { defineI18n } from "typedintl";
import { bindErrors, createProblems } from "typedintl/errors";
import { i18nMiddleware, problemHandler } from "typedintl/server/hono";
import { icuSyntax } from "typedintl/syntax/icu";
import { apiErrors } from "../contract/errors";
import { errors } from "../locales/en/errors";

const i18n = defineI18n({
  locales: ["en"],
  messages: { errors },
  syntax: icuSyntax,
  errors: bindErrors(apiErrors),
});
const localized = createProblems(apiErrors, { localize: i18n });

export const app = new Hono();
app.use(i18nMiddleware(i18n));
app.onError(problemHandler(localized)); // adds Content-Language when the problem was localized
```

`problemHandler` also maps Hono's `HTTPException` 400, 404 and 413 to `request.malformed`, `request.not_found` and `request.body_too_large` when the registry has them.

## Frontend

```ts title="client/errors.ts"
import { createIntl } from "typedintl";
import { createErrorClient } from "typedintl/errors";
import { icuSyntax } from "typedintl/syntax/icu";
import { apiErrors } from "../contract/errors";
import { errors as enErrors } from "../locales/en/errors";

export const intl = createIntl({
  defaultLocale: "en",
  locales: { en: { errors: enErrors } },
  syntax: icuSyntax,
});

export const errorClient = createErrorClient(apiErrors, { intl });

export async function buyCredits(): Promise<string | undefined> {
  const response = await fetch("/api/credits", { method: "POST" }).catch((error: unknown) => error);
  if (response instanceof Response && response.ok) return undefined;
  const problem = await errorClient.parse(response);
  if (errorClient.is(problem, "credits.insufficient")) {
    console.info(problem.params.required - problem.params.balance, "credits missing");
  }
  const { message, supportText } = errorClient.present(problem);
  return supportText === undefined ? message : `${message} ${supportText}`;
}
```

`parse()` accepts a `Response`, a thrown fetch error, a `ProblemError` or a parsed body, and returns one of three kinds:

| Kind       | When                                                         | Renders                                     |
| ---------- | ------------------------------------------------------------ | ------------------------------------------- |
| `known`    | The code is in the registry and every required param decoded | `errors.<code>.message` with formatted args |
| `degraded` | Registry code, but a required param is missing or ill-typed  | `errors.<code>.title`, else `generic`       |
| `unknown`  | The code is not in the registry (or there is none)           | `generic.client` / `server` / `network`     |

Decode rules: unknown extra params are dropped. Only problems the client decoded itself are trusted. A response body or a `ProblemError` payload shaped like a decoded problem (`kind: "known"`) is decoded again, and so is an object passed straight to `message()`, `present()` or `toFormErrors()`. An unknown enum value does not degrade; it is kept, reported through `onIssue`, and labeled with `errors.enums.<enum>._other`. A fetch `TypeError` becomes `network.offline`, `AbortError` becomes `network.aborted` (presented as `"silent"`), `TimeoutError` becomes `network.timeout`, a non-JSON body becomes `response.invalid`, and a 5xx that does not decode to a registry code becomes `internal.unexpected`. `supportText` (`errors.support` with `{id}`) is set for 5xx, unknown and `internal.unexpected` problems; the id is the request id, or a generated `c_…` reference.

`onIssue` reports `unknown-code`, `invalid-params`, `unknown-enum-value`, `missing-message` and `contract-skew` (the server's `Typedintl-Contract` header differs from the client registry).

Problems are plain JSON. `problemSerializer` carries a `ProblemError` across SSR boundaries, such as TanStack Start's `createSerializationAdapter` or Next server actions:

- A problem from `problems.problem()` serializes to the same sanitized document `toBody` sends: declared params only, `detail` only when allowed, and `internal.unexpected` when it cannot be encoded.
- A problem the client decoded serializes to its decoded fields.
- Any other `ProblemError` serializes to `internal.unexpected`.

The restored error holds that document as untrusted data. `errorClient.from(error)` decodes it through the registry again.

### With `defineI18n`

`bindErrors(registry, options?)` hands the registry and the `createErrorClient` options to [`defineI18n`](../reference/typedintl.md#definei18noptions). The default catalog's `errors` section is then checked against the registry at the `defineI18n` call (the same check as `errorMessages`), and the result carries the client:

```ts title="client/i18n.ts"
import { bindErrors } from "typedintl/errors";
import { defineI18n } from "typedintl/providers/react";
import { icuSyntax } from "typedintl/syntax/icu";
import { apiErrors } from "../contract/errors";
import { errors } from "../locales/en/errors";

export const i18n = defineI18n({
  messages: { errors },
  syntax: icuSyntax,
  errors: bindErrors(apiErrors, { onIssue: (issue) => console.warn(issue) }),
});
export const { IntlProvider, useErrorClient } = i18n;
```

- `i18n.errors` is an error client bound to `i18n.intl`; it follows the active locale.
- `i18n.forLocale(locale).errors` is a client fixed to one locale, for emails and other server-side rendering.
- In React, `useErrorClient()` returns the client of the nearest `IntlProvider`'s instance. It re-renders on locale change and returns a new client then, so memoized presentations recompute:

```tsx title="client/CheckoutError.tsx"
import { useMemo } from "react";
import type { Problem } from "typedintl/errors";
import type { apiErrors } from "../contract/errors";
import { useErrorClient } from "./i18n";

export function CheckoutError({ problem }: { readonly problem: Problem<typeof apiErrors> }) {
  const errors = useErrorClient();
  const { message, supportText } = useMemo(() => errors.present(problem), [errors, problem]);
  return <p role="alert">{supportText === undefined ? message : `${message} ${supportText}`}</p>;
}
```

The client code is only bundled when you pass `errors`, so apps without an error contract do not pay for it.

## Forms

`errorClient.toFormErrors(problem)` returns the `ApiErrorPayload` the form helpers already understand. Field errors keep their registry code and JSON params, untranslated. Pass the client's registry-aware translator, `errorClient.t`, to the helpers: it formats params by their declared type on every render, so server errors re-translate when the locale changes.

```ts title="client/signup.ts"
import {
  applyApiErrorsRHF,
  createZodV4ErrorMap,
  formatFieldError,
  tiError,
  type RHFSetErrorFn,
} from "typedintl/forms";
import { z } from "zod";
import { apiErrors } from "../contract/errors";
import { errorClient } from "./errors";

// Client-side Zod issues map onto the same registry codes the server uses.
const errorMap = createZodV4ErrorMap({ registry: apiErrors });

export const signupSchema = z.object({
  email: z.email({ error: errorMap }),
  password: z.string().min(8, { error: errorMap }),
  plan: z.string().refine((plan) => plan !== "legacy", {
    params: tiError(apiErrors, "credits.plan_required", { plan: "pro" }),
    error: errorMap,
  }),
});

export async function submit(response: Response, setError: RHFSetErrorFn): Promise<void> {
  const problem = await errorClient.parse(response);
  applyApiErrorsRHF(setError, errorClient.toFormErrors(problem, { fields: ["email", "password"] }));
}

// In the component: formatFieldError(errors.email, errorClient.t)
export const renderFieldError = (error: Parameters<typeof formatFieldError>[0]): string =>
  formatFieldError(error, errorClient.t);
```

- `fieldMap` renames server paths; with `fields`, errors for paths the form does not have go to the form banner.
- `createZodV4ErrorMap({ registry })` and `problems.validation(issues)` share one table (`too_small` on a string becomes `validation.min_length { min, unit }`, `invalid_format` becomes `validation.format { format }`, and so on), so a client that skipped validation gets the same codes from the server. Client and server messages live under `errors.validation.*`; the separate `validation.*` namespace is no longer needed.
- `tiError(registry, code, params)` types a refinement's code and params from the registry.
- A plain `intl.t` also finds `errors.<code>.message`, which is enough for messages whose params are numbers and strings.

## Sharing the contract

- **Monorepo or package**: export the registry module (`contract/errors.ts`) and import it on both sides.
- **JSON for other repos and languages**: `typedintl gen errors --lang json --registry contract/errors.ts --out errors.registry.json` writes the canonical projection (sorted keys, defaults filled in, transport codes included) against the JSON Schema `typedintl/errors-registry@1` shipped in `typedintl/schema/errors-registry-1.json`. Add `--public` to strip descriptions, owners, extensions and codes marked `"visibility": "internal"`, for example to serve `/.well-known/errors.registry.json`. `toRegistryJson()` does the same at runtime.
- **JSON-first projects** (another language owns the registry): TypeScript cannot import JSON with literal types, so generate a data module:

```sh
typedintl gen errors --lang ts --registry ./errors.registry.json --out src/errors.registry.ts
```

The output is `export const apiErrors = defineErrors({ …registry json… } as const)` and its type, nothing else: no switches and no per-code functions. The registry is validated first and nothing is written when it has issues.

### Vendoring the contract in another repository

When the registry lives in another repository (a polyrepo, or a Go or Python backend), vendor a copy and pin it with a lock file. `typedintl contract pull` reads the registry from a path, an `https://` URL (for example the backend's `/.well-known/errors.registry.json`) or a git repository, validates it, writes it to `errors.registry.json`, generates the files you ask for and writes `errors.registry.lock.json`:

```sh
typedintl contract pull \
  --from git+https://github.com/acme/api.git#contract/errors.registry.json \
  --gen ts:src/errors.registry.ts
```

A Go or Python service generates its code the same way: `--gen go:internal/apierrors/errors_gen.go,package=apierrors` writes the Go package (registry file plus runtime files) and `--gen py:app/api_errors.py` the Python module. The lock records every `--gen` target and the hash of every file it generated, so `contract check` also catches stale Go and Python output.

```json title="errors.registry.lock.json"
{
  "source": "git+https://github.com/acme/api.git#contract/errors.registry.json",
  "name": "shop-api",
  "version": "1.3.0",
  "sha256": "9f2c…",
  "targets": [{ "lang": "ts", "out": "src/errors.registry.ts" }],
  "generated": { "src/errors.registry.ts": "sha256:4b1a…" }
}
```

Commit all three files. `sha256` is the contract hash (`registryHash`): the registry's canonical JSON (sorted keys, defaults filled in) without documentation (`title`, `description` at every depth, domain `owner`, `extensions`), so it changes exactly when the wire contract does. The generated Go, Python and TypeScript files carry the same hash in their `Contract:` header. To update, run `typedintl contract pull` again: without `--from` it reads the source from the lock. Use `#<tag>:<path>` to pin a git tag, for example `#v1.3.0:contract/errors.registry.json`. Git sources need `git` on the `PATH`. Paths must stay inside the workspace root unless you pass `--allow-outside-root`, and no output is ever written through a symlink. HTTPS fetches follow redirects only to `https`, stop at 10 MB and time out after 30 seconds.

`typedintl contract check` is the CI gate on the consumer side. It fails (exit 1) when the vendored file no longer matches the lock (edited by hand), when a file one of the lock's `targets` generates is missing, stale or edited, or the lock's `generated` list does not match what the targets produce, and when the source's contract hash has moved on (documentation-only differences are listed as information and do not fail). The source is `--against <source>`, or the lock's `source` when that is a local path that exists. Network sources (`https://`, `git+https://`) are never fetched implicitly, so pass them with `--against`:

```sh
typedintl contract check --format github
typedintl contract check --against https://api.example.com/.well-known/errors.registry.json
```

`examples/api-contract` runs `contract pull --from src/errors.ts` to write its JSON and lock, and `contract check` (which compares with `src/errors.ts`, the lock's source) in `pnpm check`. `examples/go-api` pulls that JSON with `--gen go:…` and runs `contract check` too.

## Versioning

The registry `version` is semver. `typedintl contract diff <old> <new>` classifies every change:

| Change                                                                                                                                                                                                                                                                                                     | Class         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Add a code, an optional param or list-item field, an enum or enum value, a surface or a domain; deprecate a code; change a code's `surface` (except away from `field`)                                                                                                                                     | minor         |
| Change `title`, `description`, `retryable`, `safeDetails` or `since`, a param or list-item field description, a retired code's `since` or `reason`, a domain owner, `extensions`                                                                                                                           | patch         |
| Add a required param or item field, flip a param's optionality, change a param type, status or origin, change `surface` away from `field` (its field error constructors disappear), remove a param, item field, enum value or surface, retire a code, remove a code without retiring it, change `typeBase` | **major**     |
| Rename a code (a code disappears and an identical one appears), reuse a retired code, remove a code from `retired`                                                                                                                                                                                         | **forbidden** |

Run it in the backend's CI against the base branch, with `--require-bump` so a release whose version bump is smaller than its changes fails:

```sh
git show origin/main:errors.registry.json > base.registry.json
typedintl contract diff base.registry.json errors.registry.json --require-bump --format github
```

Forbidden changes always fail. Before 1.0.0, a minor bump covers major changes and a patch bump covers minor ones.

**Version skew.** Minor changes are safe for older clients: new codes decode as `unknown` (generic copy plus `onIssue`), new optional params are ignored and new enum values use `_other`. A required param made optional is major because an older client would degrade a problem without it. When a server is rolled back, only major changes can hurt, and they surface as `degraded` problems, not as values that lie about their type. A server that sends the `Typedintl-Contract` header lets the client report `onIssue({ kind: "contract-skew", server, client })`.

### Adopting a code-list-v3 registry

`typedintl import-registry` converts code-list's schema v3 `registry.public.json` into a typedintl registry, so you can adopt the contract without rewriting it:

```sh
typedintl import-registry --from code-list-v3 contracts/registry/errors/registry.public.json \
  --name code-list --contract-version 3.0.0 --out errors.registry.json
```

- Codes, statuses, surfaces, `retryable`, `safeDetails`, titles, deprecations, domains, enums and every param type map one to one. Optional params stay optional and everything else becomes required.
- code-list's extra surfaces (`checkout`, `media`) are declared in `surfaces`.
- `origin: "auth"` becomes `server`, with the original kept in `extensions["x-code-list"].origin`. Client codes drop their `status: 0`.
- `since` keeps code-list's month format (`"2026-10"`). Retired codes (plain strings) become `{ code }`.
- `legacyNumericCodes` and `detail` templates move to `extensions["x-code-list"]`, keyed by code, for a legacy envelope adapter. Unknown fields are kept there too, with a warning.
- code-list's `"version": 3` is the schema version, so pass the contract version with `--contract-version`.

The result is validated before it is written. Then generate TypeScript with `gen errors --lang ts`, point `errors.registry` at it in `typedintl.config.ts`, and gate later changes with `contract diff --require-bump`.

## Checking catalogs in CI

`errorMessages` checks TypeScript catalogs while you type. `typedintl check` runs the same core rules on every locale, including JSON catalogs, once the registry is in the config:

```ts title="typedintl.config.ts"
import { defineConfig } from "typedintl/config";

export default defineConfig({
  locales: ["en", "de"],
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
  errors: { registry: "contract/errors.ts" }, // or a .json registry; namespace defaults to "errors"
});
```

A TypeScript registry is imported with Node's type stripping, like the config. The `errors` section is then matched against the registry instead of the source: `errors.<code>.{message,title,action}`, `errors.enums.*`, `errors.generic.*` and `errors.support` are never reported as unused (`message(problem)` looks them up by code), so `ignoreUnused: ["errors.*"]` is no longer needed. The rules:

| Rule                              | Default | Reports                                                                                     |
| --------------------------------- | ------- | ------------------------------------------------------------------------------------------- |
| `error-message-missing`           | error   | A code (transport codes excepted) without `errors.<code>.message` in a locale.              |
| `error-message-orphan`            | warning | A message for a code that is not in the registry, or a key other than message/title/action. |
| `error-param-undeclared`          | error   | A message that uses a `{param}` its code does not declare.                                  |
| `error-param-optional-in-message` | error   | A message that uses an optional param (it may be absent at runtime).                        |
| `error-param-type-mismatch`       | error   | A placeholder formatted in a way its param type does not allow (table below).               |
| `error-enum-label-missing`        | error   | An enum value without `errors.enums.<enum>.<value>` in a locale.                            |
| `error-registry-invalid`          | error   | The registry cannot be loaded or fails validation; the other error rules are skipped.       |
| `error-generic-missing`           | warning | `errors.generic.client`, `.server`, `.network` or `errors.support` missing in a locale.     |
| `error-title-has-params`          | error   | A `title` or `action` with a placeholder (they render without params).                      |
| `error-action-parity`             | error   | An `action` that exists in a locale but not in the default locale.                          |

When the default locale has a message and another locale lacks it, `missing-key` reports it, as for any key.

`typedintl check --render-errors` goes one step further: it renders every code in every locale through the real runtime (your catalogs, `createIntl` and `createErrorClient`), with a sample value for each param synthesized from its type, and reports `error-render-failed` for a message (or title or action) that throws, renders empty, keeps a `{placeholder}` or renders its own key. The examples run it in `pnpm check`.

`error-param-type-mismatch` checks how each ICU argument is formatted against the declared type of its param. Only numbers and strings reach a message as raw values. Every other type arrives as a string typedintl already formatted for the locale (an enum label, a list, a date, an amount of money), so it only fits a plain `{x}`:

| Param type                                                                           | Allowed in a message                                            |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `integer`, `number`                                                                  | `{n}`, `{n, number}`, `{n, plural, …}`, `{n, selectordinal, …}` |
| `string`                                                                             | `{s}`, `{s, select, …}`                                         |
| `boolean`                                                                            | `{b, select, true {…} false {…} other {…}}`                     |
| `enum`, `list`, `datetime`, `date`, `duration_seconds`, `money`, `bytes`, `currency` | `{x}`                                                           |

So `{total, number}` on a `money` param, `{at, date}` on a `datetime` and `{name, plural, …}` on a `string` are errors.
