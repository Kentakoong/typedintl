import type { LookupPath, TranslationFn } from "../core/types.js";

/** Canonical field path: string keys and numeric array indices. */
export type FieldPath = readonly (string | number)[];

/** Path rendering: `"dot"` gives `items.0.name`, `"bracket"` gives `items[0].name`. */
export type PathStyle = "bracket" | "dot";

/**
 * Renames server field paths to form field names: a lookup table keyed by bracket or dot path,
 * or a function returning the target path (or `undefined` to keep the original).
 */
export type FieldMap =
  | Readonly<Record<string, string | FieldPath>>
  | ((dotPath: string, bracketPath: string) => string | FieldPath | undefined);

/** A translatable validation error: a message code plus interpolation params. */
export interface TypedIntlError<
  TCode extends string = string,
  TParams extends Record<string, unknown> | undefined = Record<string, unknown> | undefined,
> {
  /** Catalog key used to translate the error, e.g. `"validation.too_small"`. */
  readonly code: TCode;
  /** Interpolation params for the translated message. */
  readonly params?: TParams | undefined;
  /** Original library message, used as a fallback when the code has no translation. */
  readonly message?: string | undefined;
}

/** An error whose message is already translated (for example by the server). */
export interface TranslatedError {
  /** Final, display-ready message. */
  readonly message: string;
  /** Marks the message as final so it is never translated again. */
  readonly translated: true;
}

/** Path segment object used by Standard Schema issues. */
export interface StandardSchemaPathSegment {
  /** The property key this segment refers to. */
  readonly key: PropertyKey;
}

/** Issue shape produced by Standard Schema validators, plus common library extras. */
export interface StandardSchemaIssue {
  /** Library-generated message. */
  readonly message: string;
  /** Path to the offending value. */
  readonly path?: readonly (PropertyKey | StandardSchemaPathSegment)[] | undefined;
  /** Zod-style issue code. */
  readonly code?: string | undefined;
  /** Valibot-style issue type. */
  readonly type?: string | undefined;
  /** Valibot-style issue kind (`"schema"`, `"validation"`, ...). */
  readonly kind?: string | undefined;
  /** Custom params attached by refinements. */
  readonly params?: Record<string, unknown> | undefined;
}

/** Minimal Standard Schema v1 interface (https://standardschema.dev). */
export interface StandardSchemaV1<TInput = unknown, TOutput = TInput> {
  /** Standard Schema entry point. */
  readonly "~standard": {
    /** Spec version, always `1`. */
    readonly version: 1;
    /** Validator library name. */
    readonly vendor: string;
    /** Validates a value; returns a value or issues, possibly asynchronously. */
    readonly validate: (
      value: unknown,
      options?: { readonly libraryOptions?: Record<string, unknown> | undefined },
    ) =>
      | { readonly value: TOutput; readonly issues?: undefined }
      | { readonly issues: readonly StandardSchemaIssue[] }
      | Promise<
          | { readonly value: TOutput; readonly issues?: undefined }
          | { readonly issues: readonly StandardSchemaIssue[] }
        >;
    /** Phantom types for inference only. */
    readonly types?: { readonly input: TInput; readonly output: TOutput } | undefined;
  };
}

/** Structural subset of a Zod v4 / Zod Mini issue, so Zod does not need to be a dependency. */
export interface ZodV4IssueLike {
  /** Issue code, e.g. `"too_small"`. */
  readonly code?: string | undefined;
  /** Library-generated message. */
  readonly message: string;
  /** Path to the offending value. */
  readonly path?: readonly (PropertyKey | StandardSchemaPathSegment)[] | undefined;
  /** The input value (never mapped into params). */
  readonly input?: unknown;
  /** Kind of value checked, e.g. `"string"`. */
  readonly origin?: string | undefined;
  /** Expected type for `invalid_type`. */
  readonly expected?: string | undefined;
  /** Lower bound for `too_small`. */
  readonly minimum?: number | bigint | undefined;
  /** Upper bound for `too_big`. */
  readonly maximum?: number | bigint | undefined;
  /** Whether the bound itself is allowed. */
  readonly inclusive?: boolean | undefined;
  /** Whether the bound must match exactly. */
  readonly exact?: boolean | undefined;
  /** Format name for `invalid_format`, e.g. `"email"`. */
  readonly format?: string | undefined;
  /** Regex source for pattern failures. */
  readonly pattern?: string | undefined;
  /** Divisor for `not_multiple_of`. */
  readonly divisor?: number | undefined;
  /** Offending keys for `unrecognized_keys`. */
  readonly keys?: readonly string[] | undefined;
  /** Allowed values for `invalid_value`. */
  readonly values?: readonly unknown[] | undefined;
  /** Per-branch issues for `invalid_union`. */
  readonly errors?: readonly (readonly ZodV4IssueLike[])[] | undefined;
  /** Nested issues. */
  readonly issues?: readonly ZodV4IssueLike[] | undefined;
  /** Custom params attached via `.refine(..., { params })`. */
  readonly params?: Record<string, unknown> | undefined;
  /** Required prefix for `invalid_format` of `starts_with`. */
  readonly prefix?: string | undefined;
  /** Required suffix for `invalid_format` of `ends_with`. */
  readonly suffix?: string | undefined;
  /** Required substring for `invalid_format` of `includes`. */
  readonly includes?: string | undefined;
  /** Hash algorithm for hash format checks. */
  readonly algorithm?: string | undefined;
}

/** Zod v4 `$ZodErrorMap`-compatible function (also valid for `zod/mini`). */
export type ZodV4ErrorMap = (issue: {
  readonly code?: string | undefined;
  readonly path?: readonly PropertyKey[] | undefined;
  readonly input?: unknown;
  readonly message?: string | undefined;
  readonly [key: string]: unknown;
}) => { message: string } | string | undefined;

/** Structural subset of a Valibot v1 `BaseIssue`, so Valibot does not need to be a dependency. */
export interface ValibotIssueLike {
  /** Issue kind: `"schema"`, `"validation"` or `"transformation"`. */
  readonly kind: string;
  /** Issue type, e.g. `"min_length"`. */
  readonly type: string;
  /** Library-generated message. */
  readonly message: string;
  /** Expected value description. */
  readonly expected?: string | null | undefined;
  /** Received value description. */
  readonly received?: string | undefined;
  /** Requirement value, e.g. the minimum length. */
  readonly requirement?: unknown;
  /** Path to the offending value. */
  readonly path?: readonly { readonly key: unknown }[] | undefined;
  /** Nested issues. */
  readonly issues?: readonly ValibotIssueLike[] | undefined;
}

/** A typedintl `t` function (or any compatible `(key, params) => string`). */
export type FormTranslator =
  | ((key: never, params?: never) => unknown)
  | TranslationFn<never, string>;

/**
 * One translator, or several tried in order (`[t, tShared]`): the first that has an error's code
 * translates it.
 */
export type FormTranslators = FormTranslator | readonly FormTranslator[];

/**
 * Renders one code's message from the params its error carries, for a message whose params the
 * display derives (a duration from seconds, a size from bytes); `undefined` when it cannot.
 */
export type FormErrorRenderer = (params: Readonly<Record<string, unknown>>) => string | undefined;

/** A bound error formatter, as `createFormErrorFormatter` returns it. */
export type FormErrorFormatter = (error: unknown) => string;

/** An error `formatError` could not translate, as {@link IssueMapOptions.onUntranslated} receives it. */
export interface UntranslatedFormError {
  /** The error as `formatError` received it (the first one, for an array). */
  readonly error: unknown;
  /**
   * The catalog key it was looked up as: an issue's mapped code (`validation.too_small`), an
   * encoded error's code or key. `undefined` for a plain string, which is not looked up.
   */
  readonly code: string | undefined;
  /**
   * The library message or plain string it carries, else its code (an encoded key's key).
   * `untranslated: "show"` shows it.
   */
  readonly text: string;
}

/** Options for mapping schema issues to {@link TypedIntlError}. */
export interface IssueMapOptions {
  /**
   * Catalog prefix for library issue codes, so a `too_small` issue maps to `validation.too_small`.
   * @default "validation"
   */
  readonly prefix?: string | undefined;
  /**
   * Catalog namespace tried first when translating a code: `auth.taken` looks up
   * `errors.auth.taken`, then `auth.taken` (same default as `createErrorResolver`). Codes under
   * `prefix` (library issues such as `validation.too_small`) are looked up as-is. Use `""` for none.
   *
   * @default "errors"
   */
  readonly namespace?: string | undefined;
  /**
   * Key probe (typically `intl.has`) so a missing namespaced key is skipped without firing
   * `onMissing`. Without it (and without a `has` on the translator), a key echoed back by `t`
   * counts as missing.
   */
  readonly has?: ((key: string) => boolean) | undefined;
  /**
   * What `formatError` does with an error no translator has: a plain string, a library issue whose
   * code has no translation, or an encoded key the catalog lacks. `"show"` returns its library
   * message, string or key, so a developer sees what is missing; `"hide"` returns `""`, so a user
   * never sees untranslated text (`""` reads as "no error to show"). Unset, it shows in
   * development and tests; in a production build (`process.env.NODE_ENV === "production"`, or no
   * `process` and no bundler replacement) it returns the translated `<prefix>.invalid` message,
   * else `""`.
   *
   * @default "show" in development and tests; the generic `<prefix>.invalid` message in production
   */
  readonly untranslated?: "hide" | "show" | undefined;
  /**
   * Called by `formatError` (and the helpers built on it, such as `createFormErrorFormatter`) for
   * each error it cannot translate: a code the translator lacks, an encoded key it lacks, a plain
   * string or a library issue with no translation. A string it returns is shown instead (another
   * namespace's formatter, a generic message); `undefined` leaves the error to `untranslated`.
   * For reporting untranslated errors and for a last resort; to try another namespace's
   * translator, pass the translators in order instead (`createFormErrorFormatter([t, tShared])`).
   *
   * @example
   * ```ts
   * const translate = createFormErrorFormatter([t, tShared], {
   *   namespace: "",
   *   onUntranslated: ({ code }) => {
   *     reportUntranslated(code);
   *     return tShared("form.invalid");
   *   },
   * });
   * ```
   */
  readonly onUntranslated?:
    | ((untranslated: UntranslatedFormError) => string | undefined)
    | undefined;
  /**
   * Renderers by code, tried before the translator: a code here is rendered from its error's
   * params (see `formErrors().raw`); `undefined` from a renderer counts as untranslated.
   */
  readonly render?: Readonly<Record<string, FormErrorRenderer>> | undefined;
}

/** Options for the Zod error maps. */
export interface ErrorMapOptions extends IssueMapOptions {
  /** Translator; when omitted, the issue is encoded for later translation with `formatError`. */
  readonly t?: FormTranslator | undefined;
  /**
   * Error-contract registry: issues map onto its codes (`validation.min_length`, ...) through the
   * same table `problems.validation()` uses on the server, and custom issues may carry a registry
   * code via `tiError(registry, code, params)`.
   */
  readonly registry?: { readonly codes: object } | undefined;
}

/** A field error as sent by an API. */
export interface ApiFieldErrorInput {
  /** Field path as a string or Standard Schema path array. */
  readonly path?: string | readonly (PropertyKey | StandardSchemaPathSegment)[] | undefined;
  /** Field path in bracket notation (used when `path` is absent). */
  readonly bracketPath?: string | undefined;
  /** Field path in dot notation. */
  readonly dotPath?: string | undefined;
  /** Error code to translate. */
  readonly code?: string | undefined;
  /** Catalog key to translate directly. */
  readonly key?: string | undefined;
  /** Interpolation params. */
  readonly params?: Record<string, unknown> | undefined;
  /** Message text, final when `translated` is true. */
  readonly message?: string | undefined;
  /**
   * Whether `message` is already translated. It is trusted as final copy, shown even with
   * `untranslated: "hide"`, so only pass payloads from your own API (or the error client's
   * `toFormErrors`).
   */
  readonly translated?: boolean | undefined;
}

/**
 * An API error response in the shapes the form helpers understand. The payload chooses what is
 * shown: `translated` messages as they are, and codes and `$typedintl` descriptors as catalog keys
 * (codes are tried under `namespace` first, then as they are). Pass only payloads from an API you
 * trust; for any other API, decode responses with `createErrorClient` and pass its `toFormErrors`.
 */
export interface ApiErrorPayload {
  /** Form-level error code. */
  readonly code?: string | undefined;
  /** Form-level catalog key. */
  readonly key?: string | undefined;
  /** Params for the form-level error. */
  readonly params?: Record<string, unknown> | undefined;
  /** Form-level message, final when `translated` is true. */
  readonly message?: string | undefined;
  /** Whether `message` is already translated. */
  readonly translated?: boolean | undefined;
  /** Explicit form-level error; takes precedence over `code`/`message`. */
  readonly form?: unknown;
  /** Field errors as an array or a `{ path: error }` record. */
  readonly fields?: readonly ApiFieldErrorInput[] | Readonly<Record<string, unknown>> | undefined;
  /** Standard Schema issues, used when `fields` is absent. */
  readonly issues?: readonly StandardSchemaIssue[] | undefined;
}

/** Error map accepted by TanStack Form. */
export interface TanStackErrorMap {
  /** Form-level error. */
  readonly form?: unknown;
  /** Field errors keyed by bracket-path field name. */
  readonly fields: Record<string, unknown>;
}

/** The part of a TanStack Form instance these helpers use. */
export interface TanStackFormLike {
  /**
   * Sets server-side errors on the form.
   *
   * @param errorMap - Errors keyed by validation channel.
   */
  setErrorMap(errorMap: {
    readonly onServer?: TanStackErrorMap | undefined;
    readonly onSubmit?: TanStackErrorMap | undefined;
  }): void;
}

/** Options for converting API errors to a TanStack error map. */
export interface ServerValidateOptions {
  /** Renames server field paths to form field names. */
  readonly fieldMap?: FieldMap | undefined;
}

/** Options for {@link applyTanStackApiErrors}. */
export interface ApplyApiErrorsOptions extends ServerValidateOptions {
  /**
   * TanStack Form validation channel to write errors to.
   * @default "onServer"
   */
  readonly channel?: "onServer" | "onSubmit" | undefined;
}

/** React Hook Form `FieldError` subset. */
export interface RHFFieldError {
  /** Error type, e.g. the error code (RHF root errors allow numbers). */
  readonly type?: string | number | undefined;
  /** Error message, possibly an encoded typedintl error. */
  readonly message?: unknown;
  /** Per-type messages when `criteriaMode` is `"all"`. */
  readonly types?: Record<string, unknown> | undefined;
}

/** React Hook Form `setError` signature (RHF's `options` has a required `shouldFocus`). */
export type RHFSetErrorFn = (
  name: never,
  error: { type?: string; message?: string; types?: Record<string, string | string[]> },
  options?: { shouldFocus: boolean },
) => void;

/**
 * Result of a {@link typedResolver} run, shaped like React Hook Form's `ResolverResult`: typed
 * output values and no errors, or empty values and field errors.
 */
export type TypedResolverResult<TOutput> =
  | { readonly values: TOutput; readonly errors: Record<string, never> }
  | {
      readonly values: Record<string, never>;
      readonly errors: { readonly [field: string]: object | undefined };
    };

/** Options for {@link typedResolver}. */
export interface TypedResolverOptions extends IssueMapOptions {
  /** Translator; when omitted, messages are encoded for later translation with `formatFieldError`. */
  readonly t?: FormTranslator | undefined;
}

/** Options for {@link applyRHFError} and {@link applyRHFApiErrors}. */
export interface ApplyRHFErrorsOptions extends TypedResolverOptions {
  /** Renames server field paths to form field names. */
  readonly fieldMap?: FieldMap | undefined;
  /**
   * Field name used for form-level errors.
   * @default "root.serverError"
   */
  readonly rootName?: string | undefined;
}

/** Narrows `K` to catalog keys that resolve to a string message, otherwise `never`. */
export type CatalogCode<TCatalog, K extends string> =
  LookupPath<TCatalog, K> extends string ? K : never;
