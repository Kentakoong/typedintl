# Forms

This guide integrates typedintl with React Hook Form, TanStack Form and Conform, and with Zod and Valibot validation messages. Keep the validation messages in a `validation` namespace of your catalog (see [Organizing translations](../guides/organizing-translations.md#shared-and-feature-namespaces)), and handle errors that come back from your server with the [API errors](api-errors.md) helpers. For a full TanStack Start app including server-side validation, see [TanStack Start](tanstack-start.md).

`typedintl/forms` connects schema validators and API errors to your catalogs. It has no runtime dependency on any form or schema library. It reads the structure of Standard Schema issues, Zod v4 and Zod Mini issues and Valibot v1 issues, and it talks to TanStack Form, React Hook Form and Conform through small structural interfaces.

The idea is **translate late**. Validation produces a code and params (`validation.too_small`, `{ minimum: 8 }`). The message you store in form state is an encoded string, and you turn it into text at render time with the current `t`. When the user switches language, error messages change without re-validating.

## Catalog keys

Form helpers use the issue code as a catalog key, under the prefix `validation` by default (change it with the `prefix` option):

| Source                                      | Code produced                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------------- |
| Zod issue `too_small`                       | `validation.too_small`, params `minimum`, `inclusive`, `origin`...            |
| Zod `invalid_format` with `format: "email"` | `validation.invalid_email`                                                    |
| Zod `custom` with `params: { code }`        | that `code`, with `params.params` (or the remaining params)                   |
| Zod `custom` without a code                 | `validation.custom`                                                           |
| Valibot issue `type: "min_length"`          | `validation.min_length`, params such as `requirement`, `expected`, `received` |
| Standard Schema issue with `code`           | the code as given, with `params`                                              |
| Anything unrecognized                       | `validation.invalid`                                                          |

```ts
// catalog
export const en = {
  validation: {
    invalid_type: "This field is required.",
    too_small: "Must be at least {minimum} characters.",
    invalid_email: "Enter a valid email address.",
    custom: "Invalid value.",
  },
} as const;
```

Unlike the [error resolver](api-errors.md), which searches several candidate keys under `errors`, the form helpers look up at most two keys. Library issue codes (`validation.*`, or your `prefix`) are looked up as they are. Any other code, such as an API code like `auth.taken`, is tried under the `errors` namespace first (`errors.auth.taken`), then as written. That is the same namespace `createErrorResolver` uses, so one catalog serves both. Change it with `namespace`, or pass `namespace: ""` to look up the code only. The library message is used as a fallback when the keys are missing, then the code.

Pass `has: intl.has` with `t` so the namespaced lookup is probed without firing `onMissing` when only the bare key exists. Without it, a key that `t` echoes back counts as missing, and `onMissing` sees the probe.

## Zod

Install an error map once. Without a `t`, it encodes each issue so you can translate at render time:

```ts
import { createIntl } from "typedintl";
import { createZodV4ErrorMap, formatError } from "typedintl/forms";
import * as z from "zod";

const en = {
  validation: {
    too_small: "Must be at least {minimum} characters.",
    invalid_email: "Enter a valid email address.",
  },
} as const;
const fr = {
  validation: {
    too_small: "Au moins {minimum} caractères.",
    invalid_email: "Adresse e-mail invalide.",
  },
} as const;
const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });

z.config({ customError: createZodV4ErrorMap() });

const schema = z.object({ email: z.email(), password: z.string().min(8) });
const result = schema.safeParse({ email: "nope", password: "short" });

const messages = result.error?.issues.map((issue) => issue.message) ?? [];
messages.map((message) => formatError(message, intl.t)); // ["Enter a valid email address.", "Must be at least 8 characters."]
await intl.setLocale("fr");
messages.map((message) => formatError(message, intl.t)); // ["Adresse e-mail invalide.", "Au moins 8 caractères."]
```

`createZodV4ErrorMap({ t: intl.t })` translates immediately with the instance's locale at validation time instead. Use that for server-side validation where no later re-render happens. `createZodMiniErrorMap` is the same function for `zod/mini`. `mapZodV4Issue(issue)` and `mapValibotIssue(issue)` give you the `{ code, params, message? }` form directly, and `mapStandardIssue` accepts any supported shape.

`formatError(error, t, options?)` accepts an encoded string, a raw issue, a `{ code, params }` error (`tiError`), a final `{ message, translated: true }` object, a plain string (returned as-is) or an array (its first element). It never throws; unusable input gives `""`.

## React Hook Form

`typedResolver(schema, options?)` is a resolver for any Standard Schema library (Zod, Valibot, ArkType, ...). You do not need `@hookform/resolvers`. It honors `criteriaMode: "all"` by collecting `types`.

```tsx
import { useForm } from "react-hook-form";
import { createIntl } from "typedintl";
import { applyApiErrorsRHF, formatFieldError, typedResolver } from "typedintl/forms";
import * as z from "zod";

const en = {
  validation: {
    too_small: "Must be at least {minimum} characters.",
    invalid_email: "Enter a valid email.",
  },
  errors: { auth: { taken: "That email is already registered." } },
} as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

const schema = z.object({ email: z.email(), password: z.string().min(8) });
type Values = z.infer<typeof schema>;

export function SignUp() {
  const form = useForm<Values>({ resolver: typedResolver(schema) }); // store encoded messages
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    const response = await fetch("/api/signup", { method: "POST", body: JSON.stringify(values) });
    if (!response.ok) {
      // Field errors land on their fields; a form-level error lands on `root.serverError`.
      // `{ code: "auth.taken" }` resolves to errors.auth.taken, like createErrorResolver.
      applyApiErrorsRHF(form.setError, await response.json(), { t: intl.t, has: intl.has });
    }
  });

  return (
    <form onSubmit={onSubmit}>
      <input {...form.register("email")} />
      <p>{formatFieldError(errors.email, intl.t)}</p>
      <input type="password" {...form.register("password")} />
      <p>{formatFieldError(errors.password, intl.t)}</p>
      <p>{formatFieldError(errors.root?.["serverError"], intl.t)}</p>
      <button type="submit">Sign up</button>
    </form>
  );
}
```

- `typedResolver(schema, { t })` translates in the resolver instead of encoding (no live re-translation). Its result has React Hook Form's `ResolverResult` shape, so `useForm({ resolver: typedResolver(schema) })` infers the form values from the schema and `handleSubmit` receives the schema output type.
- `applyApiErrorsRHF(setError, payload, { t, has, namespace, fieldMap, rootName, prefix })` sets one error per field and a form-level error on **`root.serverError`** (change it with `rootName`). A payload error with no path is form-level.
- `applyRHFError(setError, path, error, options)` applies a single error. An empty path targets the root error.
- `formatFieldError(fieldError, t, options)` formats a React Hook Form `FieldError` or an encoded string, and falls back to translating the error `type`.

## TanStack Form

```tsx
import { useForm } from "@tanstack/react-form";
import { createIntl } from "typedintl";
import { applyApiErrors, formatError } from "typedintl/forms";

const en = {
  validation: { invalid_email: "Enter a valid email." },
  errors: { auth: { taken: "That email is already registered." } },
} as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

export function SignUp() {
  const form = useForm({
    defaultValues: { email: "", items: [{ name: "" }] },
    onSubmit: async ({ value, formApi }) => {
      const response = await fetch("/api/signup", { method: "POST", body: JSON.stringify(value) });
      if (!response.ok) {
        // API names the field "user_email"; the form calls it "email". Items keep bracket paths: "items[0].name".
        applyApiErrors(formApi, await response.json(), { fieldMap: { user_email: "email" } });
      }
    },
  });

  return (
    <form.Field name="email">
      {(field) => (
        <p>
          {field.state.meta.errors
            .map((error) => formatError(error, intl.t, { has: intl.has }))
            .join(" ")}
        </p>
      )}
    </form.Field>
  );
}
```

`applyApiErrors` stores the server's `{ code, params }` records as they are, and `formatError` translates them at render time. Pass `formatError` the same `namespace` and `has` options, so an API code like `auth.taken` finds `errors.auth.taken`.

`applyApiErrors(form, payload, { fieldMap, channel })` writes to the `onServer` channel by default (use `channel: "onSubmit"` to write there instead) and returns the error map it applied. `toServerValidateResult(payload, options)` returns the same `{ form?, fields }` map for TanStack Start's `createServerValidate`. Field names use bracket paths (`items[0].name`).

## Conform

`formatConformErrors` formats a `field.errors` array, or a whole `submission.error` map, with the active translator:

```ts
import { createIntl } from "typedintl";
import { formatConformErrors } from "typedintl/forms";

const en = { validation: { invalid_email: "Enter a valid email." } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });

const submissionError = { email: ['\u001Eti:"validation.invalid_email"'], name: null };

formatConformErrors(submissionError.email, intl.t); // ["Enter a valid email."]
formatConformErrors(submissionError, intl.t); // { email: ["Enter a valid email."], name: [] }
```

## API error payloads

`applyApiErrors`, `applyApiErrorsRHF` and `toServerValidateResult` read an `ApiErrorPayload`:

| Field                                     | Meaning                                                                                                                             |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `fields`                                  | An array of `{ path \| bracketPath \| dotPath, code, key, params, message, translated }`, or a record `{ "items[0].name": error }`. |
| `issues`                                  | Standard Schema issues, used when `fields` is absent.                                                                               |
| `form`                                    | An explicit form-level error. Takes precedence over `code` and `message`.                                                           |
| `code`, `params`, `message`, `translated` | A form-level error.                                                                                                                 |

An error with `translated: true` and a `message` is final and is never run through `t` again. The first error for a path wins, and errors with an empty path become the form-level error when no other form-level error is given. `fieldMap` renames server paths: a record keyed by bracket or dot path, or a function `(dotPath, bracketPath) => string | undefined`.

## Typed codes and encoding

`tiError("validation.too_small", { minimum: 3 })` builds a `{ code, params }` error. With a catalog type argument it checks the code and params against the catalog:

```ts
import { tiError, encodeError, decodeError } from "typedintl/forms";

const en = { validation: { too_small: "Must be at least {minimum} characters." } } as const;

const error = tiError<typeof en>("validation.too_small", { minimum: 3 });
const encoded = encodeError(error); // "\u001Eti:[\"validation.too_small\",{\"minimum\":3}]"
decodeError(encoded); // { code: "validation.too_small", params: { minimum: 3 } }
decodeError("plain text"); // undefined
```

The prefix is the control character U+001E, which never appears in text a user sees, so a plain message cannot be mistaken for an encoded one. Params are made JSON-safe on the way in: `bigint` becomes a decimal string, `Date` an ISO string.

## Field paths

`parseFieldPath`, `formatPath`, `toDotPath` and `toBracketPath` are exported from both `typedintl/forms` and `typedintl/errors`:

```ts
import { formatPath, parseFieldPath, toBracketPath, toDotPath } from "typedintl/forms";

parseFieldPath("items[0].email"); // ["items", 0, "email"]
parseFieldPath(["items", 0, "email"]); // ["items", 0, "email"]
parseFieldPath("a.__proto__.b"); // [] (unsafe segments reject the whole path)
formatPath(["items", 0, "email"], "bracket"); // "items[0].email"
formatPath(["items", 0, "email"], "dot"); // "items.0.email"
toDotPath(["items", 0, "email"]); // "items.0.email"
toBracketPath(["items", 0, "email"]); // "items[0].email"
```

## Aliases

Each of these names an existing export, for consistent naming across the library: `applyRHFApiErrors` (`applyApiErrorsRHF`), `applyTanStackApiErrors` (`applyApiErrors`) and `typedIntlError` (`tiError`). From `typedintl/syntax/i18next`, `createI18nextSyntax` is an alias of `i18nextSyntax`.
