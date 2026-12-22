import type { Namespace } from "../core/types.js";
import type { ApiErrorPayload, ApiFieldErrorInput, FieldMap } from "../forms/types.js";
import type { ProblemError } from "./problem-error.js";
import type { ErrorParamFormatters } from "./registry/format.js";
import type {
  CodeOf,
  ContextInputOf,
  ContextNameOf,
  ErrorRegistry,
  HasContext,
  HasRequiredParams,
  OriginOf,
  ParamsOf,
  RegistryLike,
  SurfaceOf,
} from "./registry/types.js";
import type { ErrorWireAdapter, FieldPath } from "./types.js";

/** Metadata every decoded problem carries. */
export interface ProblemMeta {
  /** HTTP status, when known. */
  readonly status?: number | undefined;
  /** Request correlation id from the server. */
  readonly requestId?: string | undefined;
  /** Id to show to users ("Error ID: …"): the request id, or a generated ref for client codes. */
  readonly supportId?: string | undefined;
  /**
   * Whether retrying may succeed: wire `retryable`, else the registry default, else (unknown
   * codes, unreadable bodies) whether the status is 408, 425, 429, 502, 503 or 504.
   */
  readonly retryable: boolean;
  /** Seconds before retrying: wire `retryAfter`, else the `Retry-After` header. */
  readonly retryAfterSeconds?: number | undefined;
  /** Server `detail` text, only kept for codes with `safeDetails` below 500. */
  readonly detail?: string | undefined;
}

interface FieldBase {
  /** Field path segments. */
  readonly path: FieldPath;
  /** Field path as `items.0.quantity`. */
  readonly field: string;
}

type KnownField<
  TRegistry extends RegistryLike,
  TCode extends CodeOf<TRegistry>,
> = TCode extends unknown
  ? FieldBase & {
      readonly kind: "known";
      readonly code: TCode;
      readonly params: ParamsOf<TRegistry, TCode>;
    }
  : never;

/** A decoded field-level error (`errors[]`). */
export type FieldProblem<TRegistry extends RegistryLike = ErrorRegistry> =
  | KnownField<TRegistry, CodeOf<TRegistry>>
  | (FieldBase & {
      readonly kind: "degraded";
      readonly code: CodeOf<TRegistry>;
      readonly params: Readonly<Record<string, unknown>>;
      readonly invalid: readonly string[];
    })
  | (FieldBase & {
      readonly kind: "unknown";
      readonly code: string | undefined;
      readonly params: Readonly<Record<string, unknown>>;
    });

/** A problem whose code is in the registry and whose params all decoded. */
export type KnownProblem<
  TRegistry extends RegistryLike,
  TCode extends CodeOf<TRegistry> = CodeOf<TRegistry>,
> = TCode extends unknown
  ? ProblemMeta & {
      readonly kind: "known";
      readonly code: TCode;
      readonly params: ParamsOf<TRegistry, TCode>;
      readonly surface: SurfaceOf<TRegistry, TCode>;
      readonly origin: OriginOf<TRegistry, TCode>;
      readonly fields: readonly FieldProblem<TRegistry>[];
    }
  : never;

/** A problem with a registry code whose required params are missing or ill-typed. */
export interface DegradedProblem<
  TRegistry extends RegistryLike = ErrorRegistry,
> extends ProblemMeta {
  /** Discriminant. */
  readonly kind: "degraded";
  /** Registry code. */
  readonly code: CodeOf<TRegistry>;
  /** The params that did decode. */
  readonly params: Readonly<Record<string, unknown>>;
  /** Names of missing or ill-typed params. */
  readonly invalid: readonly string[];
  /** Registry surface of the code. */
  readonly surface: SurfaceOf<TRegistry>;
  /** Field-level errors. */
  readonly fields: readonly FieldProblem<TRegistry>[];
}

/** A problem whose code is not in the registry (or that had no code). */
export interface UnknownProblem<
  TRegistry extends RegistryLike = ErrorRegistry,
> extends ProblemMeta {
  /** Discriminant. */
  readonly kind: "unknown";
  /** The code the server sent, if any. */
  readonly code: string | undefined;
  /** Raw params (untyped). */
  readonly params: Readonly<Record<string, unknown>>;
  /** Field-level errors. */
  readonly fields: readonly FieldProblem<TRegistry>[];
}

/** A decoded problem: `known`, `degraded` or `unknown`. */
export type Problem<TRegistry extends RegistryLike = ErrorRegistry> =
  | KnownProblem<TRegistry>
  | DegradedProblem<TRegistry>
  | UnknownProblem<TRegistry>;

/** Diagnostics reported through `onIssue`. */
export type ErrorClientIssue =
  /** The code is not in the registry. */
  | { readonly kind: "unknown-code"; readonly code: string | undefined; readonly field?: string }
  /** Required params missing or ill-typed (the problem degraded). */
  | {
      readonly kind: "invalid-params";
      readonly code: string;
      readonly invalid: readonly string[];
      readonly field?: string;
    }
  /** An enum value the registry does not know (kept, labeled with `_other`). */
  | {
      readonly kind: "unknown-enum-value";
      readonly code: string;
      readonly param: string;
      readonly enum: string;
      readonly value: string;
    }
  /**
   * The server's `Typedintl-Contract` header differs from the client registry. Reported once for
   * each contract a server names (at most 16), not for every response.
   */
  | { readonly kind: "contract-skew"; readonly server: string; readonly client: string }
  /** The catalog has no message for a code. */
  | { readonly kind: "missing-message"; readonly code: string; readonly key: string }
  /**
   * The `context` option did not give a context param of the registry (missing, of the wrong
   * type, or the function threw). A message that uses one renders its title or generic copy.
   */
  | { readonly kind: "invalid-context"; readonly invalid: readonly string[] }
  /**
   * A registry given as a loader failed to load (the import rejected, or the module has no
   * registry export). Problems decode as `unknown` until a later call loads it.
   */
  | { readonly kind: "registry-load-failed"; readonly error: unknown };

/** What a UI needs to render a problem. */
export interface Presentation<TRegistry extends RegistryLike = ErrorRegistry> {
  /** Where to show it; `"silent"` for aborted requests. */
  readonly surface: SurfaceOf<TRegistry> | "silent";
  /**
   * Param-free title from `errors.<code>.title`, else the generic title for the problem's status
   * (`generic.<status>.title`, then `generic.<class>.title`).
   */
  readonly title?: string | undefined;
  /** Localized message, never empty, never the title again (the generic copy stands in). */
  readonly message: string;
  /** Param-free call to action from `errors.<code>.action`. */
  readonly action?: string | undefined;
  /** Whether retrying may succeed. */
  readonly retryable: boolean;
  /** Seconds before retrying. */
  readonly retryAfterSeconds?: number | undefined;
  /**
   * `errors.support` with `{id}` when the person can only report the problem: 5xx, unknown and
   * `internal.unexpected` problems, and one whose own message cannot be shown (missing, or its
   * params degraded in a way that changes it, or unshowable).
   */
  readonly supportText?: string | undefined;
  /**
   * The catalog key `message` came from, without its namespace: `<code>.message`, `<code>.title`
   * or `generic.<status or class>.message`. Absent for the registry title or the built-in
   * fallback. `messageKey === \`${code}.message\`` tells the code's own words from stand-ins.
   */
  readonly messageKey?: string | undefined;
  /**
   * The context params whose value changes `message` (absent when none does): the message prints
   * them or selects on them. Copy that depends on the screen is a context param, such as
   * `{unsavedWork, select, true {…} other {Reload the page.}}`, and this tells a screen that the
   * message gives such advice. Found by rendering with probe values (each boolean and enum value,
   * `0`, `1` and `2` for a number, and the current value), so a string param's select is missed
   * while its current value lands on `other`: the cases it does not reach are never tried.
   */
  readonly contextUsed?: readonly ContextNameOf<TRegistry>[] | undefined;
  /** The error namespace `messageKey` was read from (`""` for none). Absent with it. */
  readonly namespace?: string | undefined;
  /** Field errors with localized messages. */
  readonly fields: readonly {
    readonly path: FieldPath;
    readonly dotPath: string;
    readonly code: string;
    readonly message: string;
  }[];
}

/**
 * A field name of form values `TValues`: a top-level key, or a path under one (`items.0.name`,
 * `items[0].name`). Any string when no values type is given.
 */
export type FormFieldName<TValues = unknown> = unknown extends TValues
  ? string
  : `${Extract<keyof TValues, string>}` | `${Extract<keyof TValues, string>}${"." | "["}${string}`;

/** Options for `errorClient.toFormErrors()`. */
export interface ToFormErrorsOptions<TValues = unknown> {
  /** Renames server field paths to form field names. */
  readonly fieldMap?: FieldMap | undefined;
  /**
   * Field names the form shows errors for, matched as prefixes: `items` takes `items.0.name`
   * (`items[0].name` is the same field). Field errors for other paths go to `unmatched` (the
   * first one also to `form`, for the banner). Typed by `TValues` when given:
   * `errors.toFormErrors<SignupValues>(problem, { fields: ["email"] })`.
   */
  readonly fields?: readonly FormFieldName<TValues>[] | undefined;
}

/** Form payload of `errorClient.toFormErrors()`: an `ApiErrorPayload` for the form helpers. */
export interface FormErrorPayload extends ApiErrorPayload {
  /** Field errors for the form's fields (all field errors without the `fields` option). */
  readonly fields: readonly ApiFieldErrorInput[];
  /**
   * Field errors whose path is not one of the form's `fields`, in order, with their paths: show
   * them in a banner or a list. The first one is also the form-level error (`form`).
   */
  readonly unmatched: readonly ApiFieldErrorInput[];
}

/** Registry code a translator key names: the code itself or `<namespace>.<code>.message`. */
type KeyCode<TRegistry extends RegistryLike, TKey extends string> =
  TKey extends CodeOf<TRegistry>
    ? TKey
    : TKey extends `${string}.${infer TCode}.message`
      ? TCode extends CodeOf<TRegistry>
        ? TCode
        : never
      : never;

/** Params of a translator key: the code's wire params for registry codes, anything otherwise. */
type TranslatorArgs<TRegistry extends RegistryLike, TKey extends string> = [
  KeyCode<TRegistry, TKey>,
] extends [never]
  ? [params?: Readonly<Record<string, unknown>>]
  : HasRequiredParams<TRegistry, KeyCode<TRegistry, TKey>> extends true
    ? [params: ParamsOf<TRegistry, KeyCode<TRegistry, TKey>>]
    : [params?: ParamsOf<TRegistry, KeyCode<TRegistry, TKey>>];

/** The `t`-shaped translator of an error client: registry codes are formatted by their declared param types. */
export interface ErrorTranslator<TRegistry extends RegistryLike = ErrorRegistry> {
  /**
   * Translate a registry code (or `<namespace>.<code>.message`) with params formatted by type;
   * any other key is passed to `intl.t` unchanged. Params of registry codes are type-checked
   * (their wire types, as `toFormErrors` carries them); use {@link ErrorTranslator.dynamic} for
   * keys and params only known at runtime.
   *
   * @param key - Registry code or catalog key.
   * @param params - Params.
   * @returns The message.
   */
  <const TKey extends string>(key: TKey, ...params: TranslatorArgs<TRegistry, TKey>): string;
  /**
   * The same translator without compile-time checks, for keys and params only known at runtime
   * (params are still decoded against the registry).
   *
   * @param key - Registry code or catalog key.
   * @param params - Params.
   * @returns The message.
   */
  dynamic(key: string, params?: Readonly<Record<string, unknown>>): string;
  /**
   * `true` for registry codes and for keys the catalog has.
   *
   * @param key - Registry code or catalog key.
   * @returns Whether the key translates.
   */
  has(key: string): boolean;
}

/** The part of a typedintl instance an error client needs. */
export interface ErrorClientIntl {
  /** Translation function. */
  readonly t: unknown;
  /** Active locale. */
  readonly getLocale: () => string;
  /** Key probe; missing keys are detected by echo without it. */
  readonly has?: ((key: string) => boolean) | undefined;
}

/** Where error messages live: a catalog namespace name, or a namespace value. */
export type ErrorNamespace = string | Namespace;

/**
 * One error namespace, or several tried in order: each key (a code's message, title or action, an
 * enum label, the generic and support copy) is read from the first namespace that has it.
 */
export type ErrorNamespaces = ErrorNamespace | readonly ErrorNamespace[];

/** Context values of a registry: the values, or a function read on every message. */
export type ErrorContextOption<TRegistry extends RegistryLike> =
  | ContextInputOf<TRegistry>
  | (() => ContextInputOf<TRegistry>);

/**
 * The `context` option of an error client: required when the registry declares context params,
 * else not accepted.
 */
export type ErrorContextOptions<TRegistry extends RegistryLike> =
  HasContext<TRegistry> extends true
    ? {
        /**
         * Values of the registry's context params, which every message, title, action and generic
         * message may use and a server never sends: an object, or a function read on every
         * message (for a value that changes, such as a product name the user's organization picked).
         */
        readonly context: ErrorContextOption<TRegistry>;
      }
    : { readonly context?: undefined };

/** Options for `createErrorClient`, but the `context` option (see {@link ErrorContextOptions}). */
export interface ErrorClientBaseOptions<TRegistry extends ErrorRegistry> {
  /** Wire adapters. @default [rfc9457Adapter, structuredCodeAdapter] */
  readonly adapters?: readonly ErrorWireAdapter[] | undefined;
  /**
   * Catalog namespace of error messages: a name, or a namespace value (the import of its
   * default-locale catalog module). A list spreads the messages over several namespaces, tried in
   * order, so a page loads only the namespace it needs (the generic copy in a small shared one,
   * every code's message in a larger one). @default "errors"
   */
  readonly namespace?: ErrorNamespaces | undefined;
  /**
   * Time zone for `datetime` params: a zone, or a function read for every message (for a zone the
   * viewer can change). The built-in formatters write a zone the runtime does not know in the
   * viewer's; `formatters` get it as given. @default the viewer's
   */
  readonly timeZone?: string | (() => string | undefined) | undefined;
  /**
   * Formatters replacing the built-in ones, by param type (`datetime`, `date`,
   * `duration_seconds`, `money`, `bytes`, `currency`, `list`), so an error writes values as the
   * rest of the app does: a 24-hour clock, minutes rounded, another calendar. Each gets the
   * decoded value plus the locale and time zone. One that returns `null` hides the value: a
   * message that prints it falls back to the code's title or the generic copy. One that throws or
   * returns `undefined` falls back to the built-in. Only the object's own properties count.
   * The built-in dates use the locale's own calendar and digits, as `{d, date}` in a message does.
   *
   * @example
   * ```ts
   * createErrorClient(apiErrors, {
   *   intl,
   *   formatters: {
   *     datetime: (value, { locale, timeZone }) =>
   *       new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone })
   *         .format(new Date(value)),
   *   },
   * });
   * ```
   */
  readonly formatters?: ErrorParamFormatters | undefined;
  /**
   * Support id for a problem.
   *
   * @param problem - The decoded problem (its own `supportId` is not set yet).
   * @returns The id, or `undefined` for the default (request id, else a generated ref when shown).
   */
  readonly supportId?: ((problem: Problem<TRegistry>) => string | undefined) | undefined;
  /**
   * Diagnostics (unknown codes, invalid params, unknown enum values, contract skew, missing
   * messages). A throwing `onIssue` (or `supportId`) is ignored: decoding never throws.
   */
  readonly onIssue?: ((issue: ErrorClientIssue) => void) | undefined;
}

/**
 * The registry a loaded module holds. It must be made by `defineErrors` (a clone, a JSON round trip
 * or a spread copy loses its mark and fails the load): the module itself, its `default` export when that is a
 * registry, else its one registry export (the generated module, `() => import("./api-errors")`).
 * A module with several registry exports and no default fails the load (`registry-load-failed`,
 * naming the exports); pick the one it means: `() => import("./api-errors").then((module) => module.apiErrors)`.
 */
export type RegistryOf<TModule> = (
  TModule extends ErrorRegistry
    ? TModule
    : {
        [TName in keyof TModule]: TModule[TName] extends ErrorRegistry ? TModule[TName] : never;
      }[keyof TModule]
) extends infer TRegistry extends ErrorRegistry
  ? TRegistry
  : never;

/** A registry loaded on first use: `() => import("./api-errors")`. */
export type RegistryLoader<TModule extends object = object> = () => PromiseLike<TModule>;

/** The registry a `createErrorClient` / `bindErrors` source gives: itself, or what its loader loads. */
export type RegistrySourceOf<TSource> =
  TSource extends RegistryLoader<infer TModule> ? RegistryOf<TModule> : RegistryOf<TSource>;

/** Options for `createErrorClient`: the base options plus `context` when the registry has context params. */
export type CreateErrorClientOptions<TRegistry extends ErrorRegistry> =
  ErrorClientBaseOptions<TRegistry> & ErrorContextOptions<TRegistry>;

/**
 * The part of a fetch `Response` the error client's signatures need. Structural, so the
 * declarations do not require the DOM lib (`lib: ["ES2023"]` consumers of `defineI18n`).
 */
export interface ResponseLike {
  /** `true` for 2xx statuses. */
  readonly ok: boolean;
}

/** Client-side decoder and renderer bound to a registry and an intl instance. */
export interface ErrorClient<TRegistry extends ErrorRegistry> {
  /**
   * The registry. For a registry given as a loader it is an empty registry until {@link ErrorClient.ready}
   * (reading it does not start the load).
   */
  readonly registry: TRegistry;
  /** `true` once the registry is loaded; always for a registry given as a value. */
  readonly ready: boolean;
  /**
   * Load the registry (once, shared by every client of the same binding) when it was given as a
   * loader. Never rejects: a failed load is reported to `onIssue` and retried by the next call.
   *
   * Until it resolves, `parse()` and `throwIfProblem()` wait for it, and the synchronous methods
   * (`from`, `message`, `present`, `toFormErrors`, `t`) treat every code as unknown: the
   * generic copy, never a throw, and they start the load.
   *
   * @returns A promise that resolves when the registry is loaded (or failed to load).
   */
  preload(): Promise<void>;
  /**
   * Call `listener` once the registry is loaded. It is a store subscription for React
   * (`useSyncExternalStore`), not an event stream: it fires once, only for a load (never for a
   * registry given as a value, which is ready already), and a listener added after the load is
   * not called, so read {@link ErrorClient.ready} first. `await client.preload()` does the same
   * for code outside React.
   *
   * @param listener - Called once, when {@link ErrorClient.ready} becomes `true`.
   * @returns Removes the listener.
   */
  subscribe(listener: () => void): () => void;
  /**
   * Decode a `Response`, a thrown fetch error, a `ProblemError` or a parsed body.
   *
   * @param input - Anything a request can fail with.
   * @returns The decoded problem.
   */
  parse(input: unknown): Promise<Problem<TRegistry>>;
  /**
   * Synchronous {@link ErrorClient.parse} for bodies that are already parsed.
   *
   * @param input - Parsed body, thrown error or `ProblemError`.
   * @returns The decoded problem.
   */
  from(input: unknown): Problem<TRegistry>;
  /**
   * Narrow to a known problem with `code`.
   *
   * @param problem - Anything.
   * @param code - Registry code.
   * @returns Whether `problem` is a known problem with that code.
   */
  is<TCode extends CodeOf<TRegistry>>(
    problem: unknown,
    code: TCode,
  ): problem is KnownProblem<TRegistry, TCode>;
  /**
   * Localized message, never empty: `known` renders its message, `degraded` its message too when
   * the missing or ill-typed params do not change it (else its title, then the generic copy),
   * `unknown` the generic copy for its status class.
   *
   * @param problem - A problem or a field problem.
   * @returns The message.
   */
  message(problem: Problem<TRegistry> | FieldProblem<TRegistry>): string;
  /**
   * Everything a UI needs: surface, title, message, action, retry info, support text, fields.
   *
   * @param problem - A problem.
   * @returns The presentation.
   */
  present(problem: Problem<TRegistry>): Presentation<TRegistry>;
  /**
   * Form payload for `applyRHFApiErrors` / `applyTanStackApiErrors` / `formatConformErrors`.
   * Codes and JSON params stay untranslated, so messages re-translate on locale change when the
   * form helpers use {@link ErrorClient.t}.
   *
   * Field errors outside the form's `fields` are kept in `unmatched` (the first one is also the
   * form-level error), so none is dropped.
   *
   * @param problem - A problem.
   * @param options - `fieldMap` and the form's `fields` (typed by the form values `TValues`).
   * @returns The payload.
   */
  toFormErrors<TValues = unknown>(
    problem: Problem<TRegistry>,
    options?: ToFormErrorsOptions<TValues>,
  ): FormErrorPayload;
  /**
   * Return `response` when it is ok, else throw a `ProblemError` holding the decoded problem.
   *
   * @param response - A fetch response.
   * @returns The same response.
   */
  throwIfProblem<TResponse extends ResponseLike>(response: TResponse): Promise<TResponse>;
  /** Registry-aware translator for the form helpers (`{ t: errors.t }`). */
  readonly t: ErrorTranslator<TRegistry>;
}

/** A `ProblemError` thrown by `throwIfProblem`. */
export type ClientProblemError<TRegistry extends ErrorRegistry> = ProblemError<Problem<TRegistry>>;

/**
 * An error registry bound to error-client options, from `bindErrors`. `defineI18n({ errors })`
 * creates the client from it, so the client code is only bundled by apps that pass one.
 */
export interface ErrorBinding<
  TRegistry extends ErrorRegistry = ErrorRegistry,
  TNamespace extends ErrorNamespaces = string,
> {
  /** The registry. */
  readonly registry: TRegistry;
  /** Catalog namespace(s) of the error messages (`undefined` for the default, `"errors"`). */
  readonly namespace?: TNamespace | undefined;
  /**
   * Create the error client for an intl instance.
   *
   * @param intl - The intl instance (or a locale-pinned one).
   * @returns The error client.
   */
  create(this: void, intl: ErrorClientIntl): ErrorClient<TRegistry>;
}
