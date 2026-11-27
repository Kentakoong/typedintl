# `typedintl/forms`

Helpers that make form-validation errors translatable and live: the schema reports a code and params, and the message is looked up in the active locale when it is displayed, so switching languages updates visible errors without re-validating. Works with Standard Schema validators (Zod, Valibot, ArkType), React Hook Form, TanStack Form and Conform. The Zod, Valibot and form-library types are structural, so none of them is a dependency of `typedintl`. Guide: [Forms](../integrations/forms.md).

```ts
import {
  createZodV4ErrorMap,
  formatError,
  formatFieldError,
  typedResolver,
  applyApiErrorsRHF,
  applyApiErrors,
  tiError,
} from "typedintl/forms";
```

## Core concepts

- A **`TypedIntlError`** is `{ code, params?, message? }`: a catalog key (for example `validation.too_small`) plus interpolation params, with the library's own message as a fallback.
- Without a translator `t`, mappers and resolvers **encode** an error as a string that starts with the control character U+001E (`encodeError`), so it can travel through string-only channels (a schema's `message`, a form library's error state). Display it with `formatError` or `formatFieldError`, which decode it and translate with the current locale.
- With a translator `t`, the message is translated immediately (a snapshot for the locale at validation time).

## Formatting and the codec

| Function                                | Signature                                                                  | Description                                                                                                                                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `formatError(error, t, options?)`       | `(error: unknown, t: FormTranslator, options?: IssueMapOptions) => string` | Format a raw Standard Schema issue, `TypedIntlError`, encoded string, translated server error or plain string. Never throws; unusable input yields `""`. Falls back to the library message, then the code. |
| `createFormErrorFormatter(t, options?)` | `(t, options?) => (error: unknown) => string`                              | A bound `formatError`.                                                                                                                                                                                     |
| `encodeError(error)`                    | `(error: TypedIntlError) => string`                                        | Encode into a `\u001Eti:` string (params are JSON-normalized).                                                                                                                                             |
| `decodeError(raw)`                      | `(raw: unknown) => TypedIntlError \| undefined`                            | Decode an encoded string; `undefined` for anything else.                                                                                                                                                   |
| `tiError(code, params?)`                | `(code, params?) => TypedIntlError`                                        | Build an error against the registered catalog (the code is type-checked when a [`Register`](typedintl.md#types)ed instance exists) or a custom code. Alias: `typedIntlError`.                              |

`FormTranslator` is a typedintl `t` function or any `(key, params?) => string`.

**`IssueMapOptions`** (also the base of the other option types):

| Option      | Type                       | Default        | Description                                                                                                                                                      |
| ----------- | -------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prefix`    | `string`                   | `"validation"` | Catalog prefix for library issue codes: a `too_small` issue maps to `validation.too_small`.                                                                      |
| `namespace` | `string`                   | `"errors"`     | Catalog namespace tried first for a code: `auth.taken` looks up `errors.auth.taken`, then `auth.taken`. Codes under `prefix` are looked up as-is. `""` for none. |
| `has`       | `(key: string) => boolean` | none           | Key probe (typically `intl.has`) so a missing namespaced key is skipped without firing `onMissing`.                                                              |

## Schema mappers and error maps

| Function                            | Description                                                                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mapStandardIssue(issue, options?)` | Map any Standard Schema v1, Zod v4, Zod Mini, Valibot v1 or `TypedIntlError` issue to a `TypedIntlError`. Unrecognized input maps to `<prefix>.invalid`.                |
| `mapZodV4Issue(issue, options?)`    | Map a Zod v4 or Zod Mini issue: `{ code: "validation.too_small", params: { minimum: 3, ... } }`.                                                                        |
| `mapValibotIssue(issue, options?)`  | Map a Valibot v1 issue: `{ code: "validation.min_length", params: { requirement: 3 } }`.                                                                                |
| `createZodV4ErrorMap(options?)`     | A Zod v4 `$ZodErrorMap` for `z.config({ customError })` or per-schema `error`. With `options.t` it translates immediately; otherwise it encodes for live retranslation. |
| `createZodMiniErrorMap(options?)`   | The same for `zod/mini`.                                                                                                                                                |

`ErrorMapOptions` is `IssueMapOptions` plus `t?: FormTranslator`.

```ts
import { createZodV4ErrorMap, formatError } from "typedintl/forms";
import * as z from "zod/v4";

z.config({ customError: createZodV4ErrorMap() }); // encode issues; translate when displayed

const result = z.string().min(3).safeParse("ab");
const message = result.error?.issues[0]?.message ?? "";
formatError(message, (key, params) => `${key} ${JSON.stringify(params)}`);
// 'validation.too_small {"origin":"string","minimum":3,"inclusive":true}' (a real `t` returns the catalog text)
```

## React Hook Form

| Function                                         | Description                                                                                                                                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typedResolver(schema, options?)`                | A resolver for `useForm({ resolver })` with no `@hookform/resolvers` dependency. Takes any Standard Schema v1 schema; `useForm` infers values from the schema input and `handleSubmit` values from its output. `options`: `IssueMapOptions` plus `t`. |
| `formatFieldError(fieldError, t, options?)`      | Display message for an RHF `FieldError`, an encoded string or nothing (`""`).                                                                                                                                                                         |
| `applyRHFError(setError, path, error, options?)` | Apply one typed or encoded error to RHF's `setError`. An empty `path` targets the root error.                                                                                                                                                         |
| `applyApiErrorsRHF(setError, payload, options?)` | Apply an [API error payload](#api-error-payloads) to RHF through `setError`. Alias: `applyRHFApiErrors`.                                                                                                                                              |

`ApplyRHFErrorsOptions` extends `TypedResolverOptions` (`IssueMapOptions` plus `t`) with:

| Option     | Type       | Default              | Description                                                                                                                                                |
| ---------- | ---------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fieldMap` | `FieldMap` | none                 | Renames server field paths to form field names: a table keyed by bracket or dot path, or a function returning the target path (or `undefined` to keep it). |
| `rootName` | `string`   | `"root.serverError"` | Field name used for form-level errors.                                                                                                                     |

```tsx
import { useForm } from "react-hook-form";
import { createIntl } from "typedintl";
import { applyApiErrorsRHF, formatFieldError, typedResolver } from "typedintl/forms";
import * as z from "zod/v4";

const en = { validation: { too_small: "Too short" }, errors: { taken: "Already taken" } } as const;
const intl = createIntl({ defaultLocale: "en", locales: { en } });
const schema = z.object({ email: z.string().min(3) });

export function SignUp() {
  const form = useForm({ resolver: typedResolver(schema) });
  return (
    <form
      onSubmit={form.handleSubmit(() =>
        applyApiErrorsRHF(
          form.setError,
          { fields: [{ path: "email", code: "taken" }] },
          { t: intl.t },
        ),
      )}
    >
      <input {...form.register("email")} />
      <p>{formatFieldError(form.formState.errors.email, intl.t)}</p>
    </form>
  );
}
```

## TanStack Form

| Function                                    | Description                                                                                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applyApiErrors(form, payload, options?)`   | Apply an API error payload to a TanStack Form through `setErrorMap`; returns the map applied. Alias: `applyTanStackApiErrors`. `options`: `fieldMap` and `channel`. |
| `toServerValidateResult(payload, options?)` | Convert a payload to the `{ form?, fields }` map TanStack Start's `createServerValidate` expects (bracket-notation field names).                                    |

| Option     | Type                       | Default      | Description                                     |
| ---------- | -------------------------- | ------------ | ----------------------------------------------- |
| `fieldMap` | `FieldMap`                 | none         | Renames server field paths to form fields.      |
| `channel`  | `"onServer" \| "onSubmit"` | `"onServer"` | TanStack validation channel to write errors to. |

## Conform

`formatConformErrors(errors, t, options?)` formats a Conform `field.errors` array to `string[]` (empty messages removed), or a `submission.error` map (`{ field: errors[] }`) to the same keys with formatted arrays.

## API error payloads

`ApiErrorPayload` is the shape the `apply*` helpers read; build it from your backend's response.

| Field                                            | Type                                              | Description                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `code`, `key`, `params`, `message`, `translated` | `string`, `string`, `Record`, `string`, `boolean` | Form-level error: a code or catalog key, params, a message that is final when `translated` is true.                                    |
| `form`                                           | `unknown`                                         | Explicit form-level error; takes precedence over `code` and `message`.                                                                 |
| `fields`                                         | `ApiFieldErrorInput[] \| Record<string, unknown>` | Field errors as an array `{ path \| bracketPath \| dotPath, code \| key, params, message, translated }` or a `{ path: error }` record. |
| `issues`                                         | `StandardSchemaIssue[]`                           | Schema issues, used when `fields` is absent.                                                                                           |

## Path helpers

`parseFieldPath`, `formatPath`, `toBracketPath` and `toDotPath` (re-exported from the shared package) convert between `items.0.name`, `items[0].name` and segment arrays; `parseFieldPath` rejects unsafe segments such as `__proto__`.

## Types

`TypedIntlError`, `TranslatedError`, `StandardSchemaV1`, `StandardSchemaIssue`, `ZodV4IssueLike`, `ValibotIssueLike`, `ZodV4ErrorMap`, `ErrorMapOptions`, `IssueMapOptions`, `TypedResolverOptions`, `TypedResolverResult`, `ApplyRHFErrorsOptions`, `ApplyApiErrorsOptions`, `ServerValidateOptions`, `ApiErrorPayload`, `ApiFieldErrorInput`, `FieldMap`, `FieldPath`, `PathStyle`, `RHFFieldError`, `RHFSetErrorFn`, `TanStackErrorMap`, `TanStackFormLike`, `CatalogCode`, `FormTranslator`.

## Related

- [`typedintl/errors`](errors.md): the same idea for whole-request API errors
- [Type safety](../guides/type-safety.md): registering the catalog so `tiError` checks codes
