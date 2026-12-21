import { isObj } from "@typedintl/shared";
import type {
  InferSyntaxParams,
  LeafPaths,
  LookupPath,
  Namespace,
  ParamsArgs,
  RegisteredCatalog,
  RegisteredSyntax,
  ScopePaths,
} from "../core/types.js";
import type {
  CodeOf,
  ErrorRegistry,
  HasRequiredParams,
  ParamsInputOf,
} from "../errors/registry/types.js";
import type { FormErrorRenderer, TypedIntlError } from "./types.js";

/**
 * Prefix marking an encoded error. U+001E (record separator) is a control character that never
 * appears in user-visible strings, so plain messages cannot collide with encoded ones.
 */
export const TI_PREFIX = "\u001Eti:";

declare const encodedErrorBrand: unique symbol;

/**
 * A {@link TypedIntlError} encoded into a string by {@link encodeError} or a {@link formErrors}
 * encoder: what a string-only channel (a schema's `message`, a form library's error) carries until
 * `formatError` translates it. The brand lets an API ask for an encoded error rather than any text.
 */
export type EncodedError = string & { readonly [encodedErrorBrand]: true };

/**
 * Create a form error descriptor for a code of an error-contract registry, with params typed by
 * the registry. Use it in refinements (`.refine(check, { params: tiError(apiErrors, code) })`)
 * together with `createZodV4ErrorMap({ registry })`, and render with the error client's `t`.
 *
 * @param registry - Registry from `defineErrors`.
 * @param code - Registry code.
 * @param params - Params; required when the code has required params.
 * @returns `{ code, params? }`.
 * @example
 * ```ts
 * tiError(apiErrors, "auth.email_taken", { email: "a@example.com" });
 * ```
 */
export function tiError<TRegistry extends ErrorRegistry, TCode extends CodeOf<TRegistry>>(
  registry: TRegistry,
  code: TCode,
  ...params: HasRequiredParams<TRegistry, TCode> extends true
    ? [params: ParamsInputOf<TRegistry, TCode>]
    : [params?: ParamsInputOf<TRegistry, TCode>]
): TypedIntlError<TCode, ParamsInputOf<TRegistry, TCode>>;
/**
 * Create a typed form error descriptor for a key of the registered catalog. The key is a type
 * parameter inferred from `code`, so only its own message's params are computed (not those of
 * every key).
 *
 * @param code - Key of the registered catalog.
 * @param params - Interpolation params; required when the message has placeholders.
 * @returns `{ code, params? }`.
 * @example
 * ```ts
 * tiError("validation.too_small", { minimum: "3" }); // "Use at least {minimum} characters"
 * ```
 */
export function tiError<
  TKey extends LeafPaths<TCatalog>,
  TCatalog = RegisteredCatalog<unknown>,
  TSyntaxId extends string = RegisteredSyntax,
>(
  code: TKey,
  ...params: ParamsArgs<InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TKey> & string>>
): TypedIntlError<LeafPaths<TCatalog>>;
/**
 * Create a typed form error descriptor directly against a catalog given as a type argument
 * (`tiError<typeof en>(code)`), or a custom code.
 *
 * @param code - Catalog key (type-checked against the catalog when one is given) or custom code.
 * @param params - Interpolation params; required when the message has placeholders.
 * @returns `{ code, params? }`.
 * @example
 * ```ts
 * tiError("validation.too_small", { minimum: "3" }); // "Use at least {minimum} characters"
 * ```
 */
export function tiError<
  TCatalog = RegisteredCatalog<unknown>,
  TSyntaxId extends string = RegisteredSyntax,
>(
  ...args: {
    [TKey in LeafPaths<TCatalog>]: [
      code: TKey,
      ...params: ParamsArgs<InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TKey> & string>>,
    ];
  }[LeafPaths<TCatalog>]
): TypedIntlError<LeafPaths<TCatalog>>;
/**
 * Create a form error descriptor for a custom code that is not checked against a catalog.
 *
 * @param code - Custom error code.
 * @param args - Params, when `TParams` is given.
 * @returns `{ code, params? }`.
 * @example
 * ```ts
 * tiError<"checkout.card_declined", { brand: string }>("checkout.card_declined", { brand: "Visa" });
 * ```
 */
export function tiError<
  TCode extends string,
  TParams extends Record<string, unknown> | undefined = undefined,
>(
  code: TCode,
  ...args: TParams extends undefined ? [] : [params: TParams]
): TypedIntlError<TCode, TParams>;
export function tiError(...args: readonly unknown[]): TypedIntlError {
  // The registry overload passes the registry first; it is only used for typing.
  const [code, params] = isObj(args[0]) ? args.slice(1) : args;
  return isObj(params) ? { code: String(code), params } : { code: String(code) };
}

/** Deepest nesting `toJsonSafe` copies; deeper values (and cycles) become `null`. */
const MAX_JSON_DEPTH = 64;

/**
 * Make params JSON-safe: BigInt becomes a decimal string and Date becomes an ISO string
 * (invalid Date becomes null). NaN/Infinity become null and `undefined` object values are
 * dropped, per JSON semantics. Own `__proto__` keys are dropped, and values nested more than 64
 * levels deep become null (so deep or cyclic params cannot overflow the stack).
 */
function toJsonSafe(value: unknown, depth = 0): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const isContainer = Array.isArray(value) || isObj(value);
  if (isContainer && depth >= MAX_JSON_DEPTH) return null;
  if (Array.isArray(value)) return value.map((item) => toJsonSafe(item, depth + 1));
  if (isObj(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      // Assigning an own `__proto__` key would swap `out`'s prototype instead of copying it.
      if (key !== "__proto__") out[key] = toJsonSafe(value[key], depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Encode a TypedIntlError into a `\u001Eti:` string for string-only channels
 * (params are JSON-normalized, see `toJsonSafe`).
 *
 * @param error - Error to encode.
 * @returns The encoded string; decode it with {@link decodeError}.
 */
export const encodeError = (error: TypedIntlError): EncodedError =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nominal EncodedError brand on the encoded string
  (TI_PREFIX +
    JSON.stringify(
      error.params === undefined ? error.code : [error.code, toJsonSafe(error.params)],
    )) as EncodedError;

/**
 * An encoder of form errors typed by one catalog, or by one namespace of it: `code` is a key of
 * `TCatalog` and the params are those of its message, required when it has placeholders. The
 * result is a string a schema can take as its message (`z.string().min(1, error("required"))`);
 * `formatError` with the translator of the same catalog (or namespace) renders it.
 *
 * `typedintl check` counts each code passed to the encoder as a use of its full key, prefixed with
 * the namespace the type argument names (`LookupPath<Catalog, "error.form">`, `typeof en.signup`).
 *
 * @returns `(code, params?) => EncodedError`.
 * @example
 * ```ts
 * const error = formErrors<typeof en.signup>();
 * const schema = z.object({ name: z.string().min(1, error("name.required")) });
 * formatError(issue, useTranslations("signup"));
 * ```
 */
export function formErrors<
  TCatalog,
  TSyntaxId extends string = RegisteredSyntax,
>(): FormErrorEncoder<TCatalog extends Namespace<infer TWords> ? TWords : TCatalog, TSyntaxId>;
/**
 * An encoder of form errors typed by a namespace: `formErrors(signup)`, where `signup` is the
 * import of its default-locale catalog module. `formatError` with `useTranslations(signup)`
 * renders what it encodes.
 *
 * @param namespace - The namespace.
 * @returns `(code, params?) => EncodedError`.
 * @example
 * ```ts
 * import signup from "./locales/en/signup";
 * const error = formErrors(signup);
 * const schema = z.object({ name: z.string().min(1, error("name.required")) });
 * ```
 */
export function formErrors<TWords, TSyntaxId extends string = RegisteredSyntax>(
  namespace: Namespace<TWords>,
): FormErrorEncoder<TWords, TSyntaxId>;
/**
 * An encoder of form errors typed by the part of a namespace below `subtree`: its codes are
 * relative to it, as `useTranslations(namespace, subtree)` and `t.scope(namespace, subtree)` read
 * them, so `formatError` with that translator renders what it encodes.
 *
 * @param namespace - The namespace.
 * @param subtree - A dotted path of a group inside it, e.g. `"billing"`.
 * @returns `(code, params?) => EncodedError`.
 * @example
 * ```ts
 * import payment from "#locales/payment";
 * const error = formErrors(payment, "billing");
 * const schema = z.object({ zip: z.string().min(1, error("zip.required")) });
 * formatError(issue, useTranslations(payment, "billing"));
 * ```
 */
export function formErrors<
  TWords,
  const TSubtree extends ScopePaths<TWords>,
  TSyntaxId extends string = RegisteredSyntax,
>(
  namespace: Namespace<TWords>,
  subtree: TSubtree,
): FormErrorEncoder<LookupPath<TWords, TSubtree>, TSyntaxId>;
export function formErrors(
  _namespace?: unknown,
  _subtree?: string,
): FormErrorEncoder<unknown, string> {
  return Object.assign(
    (code: string, ...params: readonly unknown[]) => encodeCode(code, params[0]),
    { raw: encodeCode, rendered: renderedError },
  );
}

/** The kind of one value a {@link RenderedError} carries, as `typeof` names it. */
export type RenderedParamKind = "string" | "number" | "boolean";

/** The values a {@link RenderedError} carries: each name with its kind. */
export type RenderedParamShape = Readonly<Record<string, RenderedParamKind>>;

interface RenderedParamTypes {
  readonly string: string;
  readonly number: number;
  readonly boolean: boolean;
}

/** The values of `TShape`, typed: `{ maximum: "number" }` is `{ readonly maximum: number }`. */
export type RenderedParams<TShape extends RenderedParamShape> = {
  readonly [TName in keyof TShape]: RenderedParamTypes[TShape[TName]];
};

/**
 * A code its display renders from values rather than translating with them, as
 * `formErrors().rendered` declares it. A call encodes it with its values, typed by its shape;
 * `render` gives the `render` entry of `createFormErrorFormatter` / `formatError` that turns them
 * into the message, called only when the decoded values have that shape.
 */
export interface RenderedError<TKey extends string, TShape extends RenderedParamShape> {
  /**
   * Encode the code with its values.
   *
   * @param params - The values the display reads.
   * @returns The encoded error.
   */
  (params: RenderedParams<TShape>): EncodedError;
  /** The code, a key of the catalog: the message the renderer formats. */
  readonly code: TKey;
  /** The values the code carries, each with its kind. */
  readonly shape: TShape;
  /**
   * The `render` entry for this code, to spread into a formatter's `render` option. The renderer
   * receives the values typed by the shape, and runs only when every value has its kind (an error
   * encoded elsewhere with other values renders as untranslated).
   *
   * @param renderer - Writes the message from the values; `undefined` counts as untranslated.
   * @returns `{ [code]: renderer }`.
   */
  render(
    renderer: (params: RenderedParams<TShape>) => string | undefined,
  ): Readonly<Record<string, FormErrorRenderer>>;
}

/** Whether `params` holds each value of `shape` with its kind. */
function hasShape<TShape extends RenderedParamShape>(
  params: Readonly<Record<string, unknown>>,
  shape: TShape,
): params is RenderedParams<TShape> {
  return Object.keys(shape).every(
    (name) => Object.hasOwn(params, name) && typeof params[name] === shape[name],
  );
}

function renderedError<TKey extends string, const TShape extends RenderedParamShape>(
  code: TKey,
  shape: TShape,
): RenderedError<TKey, TShape> {
  return Object.assign((params: RenderedParams<TShape>) => encodeCode(code, params), {
    code,
    shape,
    render: (renderer: (params: RenderedParams<TShape>) => string | undefined) => {
      const entry: FormErrorRenderer = (params) =>
        hasShape(params, shape) ? renderer(params) : undefined;
      return { [code]: entry };
    },
  });
}

/** Encode `code` with `values` when they are an object, else alone. */
const encodeCode = (code: string, values: unknown): EncodedError =>
  encodeError(isObj(values) ? { code, params: values } : { code });

/**
 * The encoder {@link formErrors} returns: a call encodes a code with its message's params; `raw`
 * encodes a code with other values the display turns into the message's params (a `render` entry
 * of `formatError`), such as seconds that a page writes as a duration in the reader's words.
 */
export interface FormErrorEncoder<TCatalog, TSyntaxId extends string> {
  /**
   * Encode a code of the catalog with its message's params.
   *
   * @param code - Key of the catalog.
   * @param params - The message's params; required when it has placeholders.
   * @returns The encoded error.
   */
  <TKey extends LeafPaths<TCatalog>>(
    code: TKey,
    ...params: ParamsArgs<InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TKey> & string>>
  ): EncodedError;
  /**
   * Encode a code of the catalog with values its `render` entry turns into the message's params.
   *
   * @param code - Key of the catalog.
   * @param params - JSON-safe values the display reads.
   * @returns The encoded error.
   */
  raw(code: LeafPaths<TCatalog>, params: Readonly<Record<string, unknown>>): EncodedError;
  /**
   * Declare a code of the catalog that the display renders from values of `shape` (seconds a page
   * writes as a duration in the reader's words, say): typed where the schema encodes it and where
   * the formatter renders it, checked at runtime before the renderer runs. Prefer it to `raw`.
   *
   * @param code - Key of the catalog.
   * @param shape - Each value's name and kind, e.g. `{ maximum: "number" }`.
   * @returns The rendered error: call it to encode, `.render(fn)` for the formatter's entry.
   * @example
   * ```ts
   * const tooLong = error.rendered("duration.tooLong", { maximum: "number" });
   * z.number().max(60, tooLong({ maximum: 60 }));
   * createFormErrorFormatter(t, {
   *   render: { ...tooLong.render(({ maximum }) => t(tooLong.code, { duration: minutes(maximum) })) },
   * });
   * ```
   */
  rendered<TKey extends LeafPaths<TCatalog>, const TShape extends RenderedParamShape>(
    code: TKey,
    shape: TShape,
  ): RenderedError<TKey, TShape>;
}

/**
 * Decode a `\u001Eti:`-encoded string back into a TypedIntlError, or undefined for plain strings.
 *
 * @param raw - Any value; non-strings and unprefixed strings yield `undefined`.
 * @returns The decoded error, or `undefined` when `raw` is not a valid encoded error.
 */
export function decodeError(raw: unknown): TypedIntlError | undefined {
  if (typeof raw !== "string" || !raw.startsWith(TI_PREFIX)) return undefined;
  const json = raw.slice(TI_PREFIX.length);
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed === "string") return { code: parsed };
    if (Array.isArray(parsed) && typeof parsed[0] === "string") {
      return isObj(parsed[1]) ? { code: parsed[0], params: parsed[1] } : { code: parsed[0] };
    }
    return undefined;
  } catch {
    // Malformed JSON after the prefix is treated as a plain string.
    return undefined;
  }
}
