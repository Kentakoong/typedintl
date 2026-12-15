/**
 * `@typedintl/core/testing`: a translator stand-in for component tests. It echoes keys (or returns
 * fixture messages) instead of loading catalogs, so a test asserts which message a component asks
 * for without depending on its wording.
 *
 * @module
 */
import { isFn, isObj, own, primitiveStr, str } from "@typedintl/shared";
import { keyOf } from "../core/helpers.js";
import type { LookupPath, ScopePaths, TranslationFn } from "../core/types.js";

/** Options for {@link createTranslationMock}. */
export interface TranslationMockOptions {
  /** Fixture messages keyed by path relative to `namespace`; other keys echo their path. */
  readonly messages?: Readonly<Record<string, string>> | undefined;
  /** Namespace of the translator under test (`useTranslations(namespace)`), stripped from keys. */
  readonly namespace?: string | undefined;
  /**
   * How a key with no fixture message writes the values it was given: `"fill"` (the default) fills
   * `{name}` placeholders, of which an echoed path has none; `"echo"` writes them after the key,
   * `key(name=value, …)`, so a test reads which values a component passed. Tag renderers are how a
   * message is drawn, not what it says, so `"echo"` does not write them.
   */
  readonly values?: "fill" | "echo" | undefined;
}

/** Values passed to a mocked call: `{name}` placeholders, and tag renderers. */
export type TranslationMockValues = Readonly<Record<string, unknown>>;

/** Values with no tag renderer: a call with these (or none) always returns a string. */
export type TranslationMockPlainValues = Readonly<
  Record<string, string | number | bigint | boolean | Date | null | undefined>
>;

/** A mocked translator: callable like `t`, with `.scope`. */
export interface TranslationMock {
  /**
   * The fixture message for `input`, else its path, with `{name}` placeholders filled in and each
   * `<tag>chunks</tag>` (or `<tag/>`) that has a renderer in `values` rendered by it, as `t` renders
   * tags. A plain string when no tag has a renderer, else the parts in order (React renders arrays).
   */
  (key: string, values?: TranslationMockPlainValues): string;
  (input: unknown, values?: TranslationMockValues): string | readonly unknown[];
  /** A mock for `t.scope(namespace)`: its keys are prefixed with `namespace`. */
  scope(namespace: string): TranslationMock;
  /** A mock for `t.list(key)`: the key's one message, as a list of one. */
  list(input: unknown, values?: TranslationMockValues): readonly (string | readonly unknown[])[];
  /**
   * A mock for `t.map(key)`: an object whose every property reads `key.property`, or, with a
   * callback (an array of message objects), an empty list: the mock holds no array to map.
   */
  map(input: unknown, values?: unknown): unknown;
  /** A mock for `t.match(key, value)`: the message at `key.value`. */
  match(
    input: unknown,
    value: string | number,
    values?: TranslationMockValues,
  ): string | readonly unknown[];
  /**
   * Whether the message exists, as `t.has` answers: with fixture `messages`, whether one is at the
   * key; without them every key exists (each echoes its path).
   */
  has(input: unknown): boolean;
}

const PLACEHOLDER_RE = /\{(?<name>[A-Za-z0-9_]+)\}/gu;
const TAG_RE =
  /<(?<tag>[A-Za-z][\w-]*)\s*\/>|<(?<open>[A-Za-z][\w-]*)>(?<chunks>[\s\S]*?)<\/\k<open>>/gu;

/**
 * The path a mocked `t()` call resolves to: the key of a string, `msg()` descriptor or `($) => $.a.b`
 * selector, without the `namespace.` prefix.
 *
 * @param input - What the component passed to `t()`.
 * @param namespace - Namespace of the translator under test.
 * @returns The key relative to `namespace`.
 * @throws {TypeError} When `input` is not a key, descriptor or selector.
 * @example
 * ```ts
 * resolveTranslationMockPath(msg("auth.title"), "auth"); // "title"
 * ```
 */
export function resolveTranslationMockPath(input: unknown, namespace?: string): string {
  const path = keyOf(input);
  if (path.length === 0) {
    throw new TypeError("Translation mock input must be a key, a msg() descriptor or a selector");
  }
  const prefix = namespace === undefined || namespace.length === 0 ? "" : `${namespace}.`;
  return prefix.length > 0 && path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** `{name}` placeholders of `message` filled from `values`; missing or non-primitive ones are kept. */
function interpolate(message: string, values: TranslationMockValues | undefined): string {
  if (values === undefined) return message;
  return message.replaceAll(PLACEHOLDER_RE, (placeholder, name: string) => {
    // Strings, numbers, booleans and bigints are written out; anything else keeps the placeholder.
    return primitiveStr(own(values, name)) ?? placeholder;
  });
}

/** Params a `msg()` descriptor carries, overridden by `values`. */
function valuesOf(input: unknown, values: TranslationMockValues | undefined) {
  const params: unknown = isObj(input) ? own(input, "params") : undefined;
  return isObj(params) ? { ...params, ...values } : values;
}

/** `text` with each tag that has a renderer in `values` replaced by its output. */
function renderTags(text: string, values: TranslationMockValues | undefined) {
  const parts: unknown[] = [];
  let last = 0;
  let rendered = false;
  for (const match of text.matchAll(TAG_RE)) {
    const name = match.groups?.["tag"] ?? match.groups?.["open"] ?? "";
    const renderer: unknown = values === undefined ? undefined : own(values, name);
    if (!isFn(renderer)) continue;
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(renderer(match.groups?.["chunks"] ?? ""));
    last = match.index + match[0].length;
    rendered = true;
  }
  if (!rendered) return text;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** `key(name=value, …)`: the values a call wrote, without its tag renderers; the key alone without any. */
function echoValues(key: string, values: TranslationMockValues | undefined): string {
  const written =
    values === undefined ? [] : Object.entries(values).filter(([, value]) => !isFn(value));
  if (written.length === 0) return key;
  return `${key}(${written.map(([name, value]) => `${name}=${String(value)}`).join(", ")})`;
}

function mockAt(
  messages: Readonly<Record<string, string>> | undefined,
  namespace: string | undefined,
  prefix: string,
  echo: boolean,
): TranslationMock {
  const pathOf = (input: unknown): string => {
    const path = resolveTranslationMockPath(input, namespace);
    return prefix + path;
  };
  const text = (input: unknown, values: TranslationMockValues | undefined): string => {
    const path = pathOf(input);
    const fixture = messages === undefined ? undefined : str(own(messages, path));
    if (fixture === undefined && echo) return echoValues(path, values);
    return interpolate(fixture ?? path, values);
  };
  function translate(key: string, values?: TranslationMockPlainValues): string;
  function translate(input: unknown, values?: TranslationMockValues): string | readonly unknown[];
  function translate(input: unknown, values?: TranslationMockValues): string | readonly unknown[] {
    const all = valuesOf(input, values);
    const message = text(input, all);
    // Only a call that passes a renderer scans for tags, so an echo stays one lookup.
    return all !== undefined && Object.values(all).some((value) => isFn(value))
      ? renderTags(message, all)
      : message;
  }
  /** The key `input` names, relative to this mock's namespace, for a key under it. */
  const relative = (input: unknown): string => resolveTranslationMockPath(input, namespace);
  return Object.assign(translate, {
    scope: (scope: string) => mockAt(messages, namespace, `${prefix}${scope}.`, echo),
    has: (input: unknown) => messages === undefined || own(messages, pathOf(input)) !== undefined,
    list: (input: unknown, values?: TranslationMockValues) => [translate(input, values)],
    map: (input: unknown, values?: unknown): unknown => {
      if (isFn(values)) return [];
      const key = relative(input);
      const entryValues = isObj(values) ? values : undefined;
      return new Proxy(
        {},
        {
          get: (_target, entry) =>
            typeof entry === "string" ? translate(`${key}.${entry}`, entryValues) : undefined,
        },
      );
    },
    match: (input: unknown, value: string | number, values?: TranslationMockValues) =>
      translate(`${relative(input)}.${String(value)}`, values),
  });
}

/**
 * A translator for component tests, in place of the one `useTranslations` / `getTranslations`
 * returns. Each call returns the fixture message for the key (relative to `namespace`), or the key
 * itself, with `{name}` placeholders filled in and tags rendered by the given renderers, so tests
 * assert on keys instead of copy.
 *
 * @param options - Fixture `messages` and the `namespace` of the translator under test.
 * @returns The mocked translator.
 * @example
 * ```ts
 * vi.mock("@/i18n", () => ({
 *   useTranslations: (namespace?: string) => createTranslationMock({ namespace }),
 * }));
 * // In the component: t("title") -> "title"; t("hello", { name: "Ada" }) -> "hello"
 * const t = createTranslationMock({ messages: { hello: "Hello {name}" } });
 * t("hello", { name: "Ada" }); // "Hello Ada"
 * createTranslationMock({ messages: { help: "Read <b>this</b>" } })("help", { b: (c) => [c] });
 * // ["Read ", ["this"]]
 * ```
 */
export function createTranslationMock(options: TranslationMockOptions = {}): TranslationMock {
  return mockAt(options.messages, options.namespace, "", options.values === "echo");
}

/**
 * {@link createTranslationMock}, typed as the translator of `TCatalog`: the type a component's
 * `useTranslations(namespace)` returns, so a mock stands where the real translator goes and a test
 * that calls it with a key, a param or a tag the catalog lacks does not compile. `TCatalog` is the
 * catalog the translator reads, the namespace's own subtree for a scoped one
 * (`LookupPath<Catalog, Namespace>`), and `options.namespace` is that namespace, stripped from keys
 * at runtime. The mock answers every member of the translator (call, `list`, `map`, `match`,
 * `scope`, `has`) with echoes, as {@link createTranslationMock} describes; only the catalog's type
 * is checked, its messages are never read.
 *
 * @param options - Fixture `messages`, the translator's `namespace` and how values are written.
 * @returns The mocked translator, typed as the catalog's.
 * @example
 * ```ts
 * vi.mock(import("@/i18n/adapter"), () => ({
 *   useTranslations: <N extends ScopePaths<Catalog>>(namespace: N) =>
 *     createTypedTranslationMock<LookupPath<Catalog, N>>({ namespace, values: "echo" }),
 * }));
 * ```
 */
export function createTypedTranslationMock<
  TCatalog,
  TSyntaxId extends string = "simple",
  TRich = never,
>(options: TranslationMockOptions = {}): TranslationFn<TCatalog, TSyntaxId, TRich> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The mock implements every member of TranslationFn at runtime (call, list, map, match, scope, has); TCatalog only types the keys a test may pass
  return createTranslationMock(options) as unknown as TranslationFn<TCatalog, TSyntaxId, TRich>;
}

/**
 * Formats `key` with `values` through a typed translator by its runtime string, as `t(key, values)`
 * renders it. For a test that sweeps every message of a catalog: its keys and values come from the
 * catalog itself, so no literal key type exists and `t`'s typed overloads cannot take them. Keep it
 * in tests; product code narrows a runtime key with `t.has(key)`.
 *
 * @param t - The translator under test (an instance's `t`, a scoped `t` or a React `t`).
 * @param key - A dotted key relative to the translator's namespace.
 * @param values - The message's params.
 * @returns What `t(key, values)` returns: a string, or rich-text parts when a tag has a renderer.
 * @example
 * ```ts
 * for (const [key, text] of flatten(messages)) translateByKey(view.t, key, sampleValues(text));
 * ```
 */
export function translateByKey(
  t: (...args: never[]) => unknown,
  key: string,
  values?: TranslationMockValues,
): unknown {
  return Reflect.apply(t, undefined, values === undefined ? [key] : [key, values]);
}

/**
 * A mock of an app's bound `useTranslations` hook (`createReactIntl(intl).useTranslations`, or
 * `defineI18n`'s), with each of its overloads: no argument, a namespace, a namespace-loading
 * promise, or both. Pass `ReactNode` as `TRich` to match a React app's hook.
 */
export interface TranslationsHookMock<
  TCatalog,
  TSyntaxId extends string = "simple",
  TRich = never,
> {
  (): TranslationFn<TCatalog, TSyntaxId, TRich>;
  <TScope extends ScopePaths<TCatalog>>(
    namespace: TScope,
  ): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId, TRich>;
  (promise: Promise<unknown>): TranslationFn<TCatalog, TSyntaxId, TRich>;
  <TScope extends ScopePaths<TCatalog>>(
    namespace: TScope,
    promise: Promise<unknown>,
  ): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId, TRich>;
}

/** Options for {@link createUseTranslationsMock}. */
export interface TranslationsHookMockOptions<
  TCatalog,
  TSyntaxId extends string = "simple",
> extends TranslationMockOptions {
  /**
   * Real messages instead of echoes: an intl instance of the same catalog (`intl.forLocale("en")`),
   * whose `t` answers each namespace through `t.scope(namespace)`. For a test that asserts the copy
   * a reader sees; `messages` and `values` are then unused.
   */
  readonly intl?: { readonly t: TranslationFn<TCatalog, TSyntaxId, unknown> } | undefined;
}

/** The real translator of `namespace` (`t.scope(namespace)`), or `t` itself for none. */
function scoped(t: { readonly scope: (namespace: never) => unknown }, namespace: string): unknown {
  if (namespace.length === 0) return t;
  // A namespace arrives as a runtime string here; the hook's overloads typed it at the call site.
  return Reflect.apply(t.scope, t, [namespace]);
}

/**
 * A stand-in for an app's bound `useTranslations` hook, typed by its catalog: a
 * `vi.mock(import("./i18n"), …)` factory that returns it is checked against the real hook, and so
 * is every call a test makes. A call echoes keys relative to the hook's namespace, as
 * {@link createTranslationMock} with that `namespace` does. Each namespace gets one mock for the
 * life of the hook, so `t` keeps its identity between renders as the real hook's does.
 *
 * @param options - Fixture `messages` (keyed by path relative to each call's namespace) and how
 *   values are written, or a real `intl` instance whose messages answer instead; a `namespace` here
 *   is ignored, since each call names its own.
 * @returns The mocked hook.
 * @example
 * ```ts
 * vi.mock(import("@/i18n/adapter"), async (importOriginal) => ({
 *   ...(await importOriginal()),
 *   useTranslations: createUseTranslationsMock<Catalog, "icu", ReactNode>({ values: "echo" }),
 * }));
 * ```
 */
export function createUseTranslationsMock<
  TCatalog,
  TSyntaxId extends string = "simple",
  TRich = never,
>(
  options: TranslationsHookMockOptions<TCatalog, TSyntaxId> = {},
): TranslationsHookMock<TCatalog, TSyntaxId, TRich> {
  const byNamespace = new Map<string, unknown>();
  const real = options.intl?.t;
  const hook = (scope?: unknown): unknown => {
    const namespace = typeof scope === "string" ? scope : "";
    const cached = byNamespace.get(namespace);
    if (cached !== undefined) return cached;
    const mock =
      real === undefined
        ? createTranslationMock({ ...options, namespace })
        : scoped(real, namespace);
    byNamespace.set(namespace, mock);
    return mock;
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- One runtime hook answers every overload: each returns the translator of its namespace (a mock implementing every member of TranslationFn, or the real instance's scoped t)
  return hook as unknown as TranslationsHookMock<TCatalog, TSyntaxId, TRich>;
}

/**
 * A stand-in for an app's bound `useLocale` hook: the `[locale, setLocale]` tuple, typed by the
 * app's locales. `setLocale` resolves at once and calls `onChange` when given.
 *
 * @param locale - The locale the hook answers.
 * @param onChange - Called with each locale the component asks for.
 * @returns The mocked hook.
 * @example
 * ```ts
 * vi.mock(import("@/i18n/adapter"), async (importOriginal) => ({
 *   ...(await importOriginal()),
 *   useLocale: createUseLocaleMock<Locale>("en"),
 * }));
 * ```
 */
export function createUseLocaleMock<TLocale extends string>(
  locale: NoInfer<TLocale>,
  onChange?: (locale: TLocale) => void,
): () => readonly [TLocale, (locale: TLocale) => Promise<void>] {
  const setLocale = (next: TLocale): Promise<void> => {
    onChange?.(next);
    return Promise.resolve();
  };
  const tuple = [locale, setLocale] as const;
  return () => tuple;
}
