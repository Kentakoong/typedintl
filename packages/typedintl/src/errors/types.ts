import type {
  InferSyntaxParams,
  IntlInstance,
  LookupPath,
  RegisteredCatalog,
  RegisteredLocale,
  RegisteredSyntax,
} from "../core/types.js";
import type { RegistryLike } from "./registry/types.js";

/** Path to a form field as segments, e.g. `["items", 0, "name"]`. */
export type FieldPath = readonly (string | number)[];

/** A single field-level error after wire-format normalization. */
export interface NormalizedFieldError {
  /** Segments locating the field the error belongs to (empty for form-level errors). */
  readonly path: FieldPath;
  /** Machine-readable error code used to look up a translation. */
  readonly code?: string | undefined;
  /** Message supplied by the server, used only when `allowServerMessage` is enabled. */
  readonly message?: string | undefined;
  /** Interpolation params for the translated message. */
  readonly params?: Record<string, unknown> | undefined;
}

/** Wire-format independent error shape that every adapter produces. */
export interface NormalizedError {
  /** Machine-readable error code, e.g. `"auth.expired"`. */
  readonly code?: string | undefined;
  /** Error domain that scopes the code, e.g. `"auth"`. */
  readonly domain?: string | undefined;
  /** HTTP status code, used for `http.<status>` fallback keys. */
  readonly status?: number | undefined;
  /** Interpolation params for the translated message. */
  readonly params?: Record<string, unknown> | undefined;
  /** Field-level errors (validation failures). */
  readonly fields?: readonly NormalizedFieldError[] | undefined;
  /** Raw message from the server, used only when `allowServerMessage` is enabled. */
  readonly serverMessage?: string | undefined;
  /** Request correlation id, if the server sent one. */
  readonly requestId?: string | undefined;
  /** Support reference id to show to end users, if the server sent one. */
  readonly supportId?: string | undefined;
  /** Whether retrying may succeed, if the server said so. */
  readonly retryable?: boolean | undefined;
  /** Seconds before retrying, if the server said so. */
  readonly retryAfterSeconds?: number | undefined;
  /** Problem `instance` URI, if any. */
  readonly instance?: string | undefined;
  /** Problem `detail` text, if any (never shown unless the registry allows it). */
  readonly detail?: string | undefined;
}

/** What an error client tells its adapters (the resolver passes nothing). */
export interface ErrorAdapterContext {
  /** The client's registry: declared param types, for wire formats whose params are strings. */
  readonly registry: RegistryLike;
}

/** Converts one wire error format into a {@link NormalizedError}. */
export interface ErrorWireAdapter<TInput = unknown> {
  /** Adapter name for debugging. */
  readonly name?: string | undefined;
  /**
   * Parses a raw wire error. Declared as a property (not a method) so parameter types are
   * checked contravariantly: an adapter typed for a narrow input cannot pose as one taking `unknown`.
   *
   * @param rawError - Untrusted error value (response body, thrown client error, ...).
   * @param context - The error client's registry; `undefined` in the resolver.
   * @returns A normalized error, or `undefined` when the shape is not recognized so the next adapter can try.
   */
  readonly parse: (
    this: void,
    rawError: TInput,
    context?: ErrorAdapterContext,
  ) => NormalizedError | undefined;
}

/**
 * Formats a single message param before interpolation.
 *
 * @param value - Current param value.
 * @param locale - Active locale of the instance.
 * @param params - All params of the message, for formatters that depend on siblings (e.g. `currency`).
 * @returns The value to interpolate; return the input unchanged when it cannot be formatted.
 */
export type ParamFormatterFn = (
  value: unknown,
  locale: string,
  params: Record<string, unknown>,
) => unknown;

/** Param name to formatter map, e.g. `{ amount: money, size: bytes }`. */
export type ParamFormatters = Readonly<Record<string, ParamFormatterFn>>;

/** Diagnostic reported through `onIssue` while resolving an error. */
export type ErrorResolverIssue =
  /** A translated message references a `{param}` that was not supplied. */
  | {
      readonly kind: "missing-param";
      /** Catalog key (with namespace) of the message. */
      readonly key: string;
      /** Name of the missing placeholder. */
      readonly param: string;
      /** Error code being resolved, if any. */
      readonly code?: string | undefined;
    }
  /** No candidate key was translated for a code, so the `unknown` fallback was used. */
  | {
      readonly kind: "missing-translation";
      /** Error code that had no translation. */
      readonly code: string;
      /** Key of the fallback message that was used instead. */
      readonly fallbackKey: string;
    }
  /** No adapter recognized the raw error. */
  | {
      readonly kind: "unrecognized-error";
      /** The raw error value that was passed in. */
      readonly rawError: unknown;
    };

/** A field error with its translated message and path renderings. */
export interface ResolvedFieldError {
  /** Segments locating the field. */
  readonly path: FieldPath;
  /** Path rendered as `items.0.name`. */
  readonly dotPath: string;
  /** Path rendered as `items[0].name`. */
  readonly bracketPath: string;
  /** Translated field label from `fields.<path>`, if available. */
  readonly label?: string | undefined;
  /** Error code of this field error. */
  readonly code?: string | undefined;
  /** Translated (or server-supplied) message; empty string if nothing resolved. */
  readonly message: string;
  /** Catalog key that produced `message`; empty string for server messages or no match. */
  readonly key: string;
}

/** Fully resolved error ready for display. */
export interface ResolvedError {
  /** Translated (or server-supplied) message; empty string if nothing resolved. */
  readonly message: string;
  /** Error code, or `"unknown"` when none was found. */
  readonly code: string;
  /** Catalog key that produced `message`; empty string for server messages or no match. */
  readonly key: string;
  /** HTTP status, if known. */
  readonly status?: number | undefined;
  /** Request correlation id, if known. */
  readonly requestId?: string | undefined;
  /** Support reference id, if known. */
  readonly supportId?: string | undefined;
  /** Resolved field-level errors. */
  readonly fields: readonly ResolvedFieldError[];
}

/** Compact error for toasts: a {@link ResolvedError} without `fields`, optionally narrowed to the first field. */
export interface ToastError {
  /** Message to show. For validation failures, the first field's message. */
  readonly message: string;
  /** Error code (the first field's code for validation failures when present). */
  readonly code: string;
  /** Catalog key that produced `message`. */
  readonly key: string;
  /** HTTP status, if known. */
  readonly status?: number | undefined;
  /** Request correlation id, if known. */
  readonly requestId?: string | undefined;
  /** Support reference id, if known. */
  readonly supportId?: string | undefined;
  /** First field error when the error is a validation failure. */
  readonly field?: ResolvedFieldError | undefined;
}

/** Options for {@link createErrorResolver}. */
export interface CreateErrorResolverOptions<
  TCatalog = RegisteredCatalog<Record<string, unknown>>,
  TLocale extends string = RegisteredLocale,
  TSyntaxId extends string = RegisteredSyntax,
> {
  /** typedintl instance used to translate messages and read the active locale. */
  readonly intl: IntlInstance<TCatalog, TLocale, TSyntaxId>;
  /**
   * Wire adapters, tried in order; the first non-empty result wins. Each adapter receives the raw,
   * untrusted error, so it must accept `unknown` and validate the shape itself.
   */
  readonly adapters: readonly ErrorWireAdapter[];
  /**
   * Catalog namespace holding error messages. Use `""` for none.
   * @default "errors"
   */
  readonly namespace?: string | undefined;
  /**
   * Fall back to the server-supplied message when no translation matches.
   * @default false
   */
  readonly allowServerMessage?: boolean | undefined;
  /** Called for diagnostics such as missing params or missing translations. */
  readonly onIssue?: ((issue: ErrorResolverIssue) => void) | undefined;
  /** Per-param formatters applied before interpolation, keyed by param name. */
  readonly paramFormatters?: ParamFormatters | undefined;
  /** Extra params merged over wire params, or a function deriving them from the error. */
  readonly contextParams?:
    | Readonly<Record<string, unknown>>
    | ((error: NormalizedError) => Readonly<Record<string, unknown>> | undefined)
    | undefined;
}

/** Pure resolver that turns raw wire errors into translated messages. Never throws. */
export interface ErrorResolver {
  /**
   * Resolves a raw error into a message, code and field errors.
   *
   * @param rawError - Untrusted error value.
   * @returns The resolved error.
   */
  resolve(rawError: unknown): ResolvedError;
  /**
   * Resolves only the field-level errors.
   *
   * @param rawError - Untrusted error value.
   * @returns Resolved field errors (possibly empty).
   */
  resolveFields(rawError: unknown): readonly ResolvedFieldError[];
  /**
   * Resolves a raw error into a compact toast-friendly shape.
   *
   * @param rawError - Untrusted error value.
   * @returns The toast error; validation failures surface their first field.
   */
  toToastError(rawError: unknown): ToastError;
}

type NormalizeSep<S extends string> = S extends `${infer A}:${infer B}`
  ? NormalizeSep<`${A}.${B}`>
  : S extends `${infer A}/${infer B}`
    ? NormalizeSep<`${A}.${B}`>
    : S;

type LookupErrorTemplate<TRoot, K extends string> =
  LookupPath<TRoot, NormalizeSep<K>> extends infer R
    ? R extends string
      ? R
      : LookupPath<TRoot, Lowercase<NormalizeSep<K>>> extends infer R2
        ? R2 extends string
          ? R2
          : never
        : never
    : never;

/** Param names of `TTemplate` under syntax `TSyntaxId`; `never` when they cannot be known. */
export type ExpectedPlaceholderKeys<
  TTemplate extends string,
  TSyntaxId extends string,
> = string extends TTemplate
  ? never
  : keyof InferSyntaxParams<TSyntaxId, TTemplate> & string extends infer TKeys extends string
    ? string extends TKeys
      ? never
      : TKeys
    : never;

type ContractKeys<TContract, TSyntaxId extends string> = [TContract] extends [never]
  ? never
  : [TContract] extends [undefined]
    ? never
    : TContract extends string
      ? ExpectedPlaceholderKeys<TContract, TSyntaxId>
      : TContract extends Record<string, unknown>
        ? keyof TContract & string
        : never;

type CheckCodeEntry<TRoot, K extends string, TContract, TSyntaxId extends string> =
  LookupErrorTemplate<TRoot, K> extends infer TTemplate extends string
    ? [TTemplate] extends [never]
      ? `Missing translation for error code "${K}"`
      : Exclude<
            ExpectedPlaceholderKeys<TTemplate, TSyntaxId>,
            ContractKeys<TContract, TSyntaxId>
          > extends infer TBad
        ? [TBad] extends [never]
          ? true
          : `Invalid placeholder "${TBad & string}" for error code "${K}"`
        : never
    : `Missing translation for error code "${K}"`;

type CollectErrorIssues<TRoot, TMessages, TSyntaxId extends string> = TMessages extends string
  ? {
      [K in TMessages]: [LookupErrorTemplate<TRoot, K>] extends [never]
        ? `Missing translation for error code "${K}"`
        : never;
    }[TMessages]
  : TMessages extends Record<string, unknown>
    ? {
        [K in keyof TMessages & string]: CheckCodeEntry<
          TRoot,
          K,
          TMessages[K],
          TSyntaxId
        > extends true
          ? never
          : CheckCodeEntry<TRoot, K, TMessages[K], TSyntaxId>;
      }[keyof TMessages & string]
    : "Invalid TMessages contract";

/**
 * Compile-time check that a catalog translates every error code in `TMessages` and that each
 * message only uses placeholders from its contract. Resolves to `true` or to the list of problems.
 *
 * Placeholders are read with the message syntax `TSyntaxId` (the registered syntax by default, so
 * ICU plurals such as `{count, plural, ...}` yield `count`). Unknown syntaxes only check that each
 * code is translated.
 *
 * @example
 * ```ts
 * type Check = VerifyErrorMessages<Catalog, { "auth.expired": { minutes: number } }>;
 * type IcuCheck = VerifyErrorMessages<Catalog, { "cart.full": { count: number } }, "errors", "icu">;
 * ```
 */
export type VerifyErrorMessages<
  TCatalog,
  TMessages,
  TPrefix extends string = "errors",
  TSyntaxId extends string = RegisteredSyntax,
> =
  CollectErrorIssues<LookupPath<TCatalog, TPrefix>, TMessages, TSyntaxId> extends infer TIssues
    ? [TIssues] extends [never]
      ? true
      : TIssues
    : never;
