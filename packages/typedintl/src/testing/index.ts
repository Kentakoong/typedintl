/**
 * `@typedintl/core/testing`: a translator stand-in for component tests. It echoes keys (or returns
 * fixture messages) instead of loading catalogs, so a test asserts which message a component asks
 * for without depending on its wording. `createTestIntl` is a real instance that records every
 * missing-translation event.
 *
 * @module
 */
import { isFn, isObj, own, str } from "@typedintl/shared";
import { keyOf } from "../core/helpers.js";
import { simpleSyntax } from "../core/syntax.js";
import type {
  LookupPath,
  Namespace,
  RegisteredLocale,
  ScopePaths,
  SyntaxAdapter,
  TranslationFn,
} from "../core/types.js";

export { createErrorClientMock } from "./error-client.js";
export { createEchoI18n, echoNamespaces, type EchoI18nOptions } from "./echo.js";
export { createTestIntl, type TestIntlOptions } from "./intl.js";
export {
  createMissRecorder,
  expectMiss,
  expectNoMisses,
  failOnMisses,
  MissError,
  preloadAll,
  watchMisses,
  type FailOnMisses,
  type FailOnMissesOptions,
  type MissKind,
  type MissMatch,
  type MissRecorder,
  type MissRecorderOptions,
  type MissSource,
  type PreloadAllOptions,
  type PreloadTarget,
  type StrictMisses,
} from "./misses.js";

/** Options for {@link createTranslationMock}. */
export interface TranslationMockOptions {
  /** Fixture messages keyed by path relative to the translator's namespace; other keys echo their path. */
  readonly messages?: Readonly<Record<string, string>> | undefined;
  /**
   * Namespace of the translator under test (`useTranslations(namespace)`): a name, or the import of
   * a catalog module. Keys are relative to it, as on the real scoped translator, and never stripped
   * of it: `t("auth.title")` in the `auth` namespace reads `auth.auth.title` there, so the mock
   * echoes `auth.title`.
   */
  readonly namespace?: string | Namespace | undefined;
  /**
   * How a key with no fixture message writes the values it was given: `"fill"` (the default) returns
   * the path as it is, as `t` returns a missing key; `"echo"` writes them after the key,
   * `key(name=value, …)`, so a test reads which values a component passed. Tag renderers are how a
   * message is drawn, not what it says, so `"echo"` does not write them.
   */
  readonly values?: "fill" | "echo" | undefined;
  /**
   * Syntax that formats fixture messages, as the app's instance does: `icuSyntax` for ICU fixtures
   * (plurals, selects), which the default simple syntax leaves as they are.
   *
   * @default simpleSyntax
   */
  readonly syntax?: SyntaxAdapter | undefined;
  /**
   * Locale fixture messages are formatted in (ICU plural rules, number and date formats).
   *
   * @default "en"
   */
  readonly locale?: string | undefined;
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
   * The fixture message for `input`, formatted with `values` by the mock's syntax as `t` formats it
   * (`{name}` placeholders filled, each `<tag>chunks</tag>` or `<tag/>` with a renderer in `values`
   * rendered by it, its chunks already rendered), else its path. A plain string when no tag has a
   * renderer, else the parts in order (React renders arrays). Values passed with a `msg()`
   * descriptor replace its params, as on `t`.
   */
  (key: string, values?: TranslationMockPlainValues): string;
  (input: unknown, values?: TranslationMockValues): string | readonly unknown[];
  /**
   * A mock for `t.scope(namespace)`, one per namespace. Under a string its keys are prefixed with
   * that string. Under a namespace import they are relative to what the call names: the namespace,
   * or its `subtree` (`t.scope(checkout, "payment")("card")` echoes `card`). Fixture `messages` are
   * looked up by the same path.
   */
  scope(namespace: string | Namespace, subtree?: string): TranslationMock;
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
   * key; without them every key but `""` exists (each echoes its path).
   */
  has(input: unknown): boolean;
}

/**
 * The key of a `t()` argument (a string, a `msg()` descriptor or a `($) => $.a.b` selector), with a
 * leading `namespace.` stripped. For hand-written mocks keyed by paths relative to a namespace;
 * {@link createTranslationMock} does not strip, as `t` does not.
 *
 * @param input - What the component passed to `t()`.
 * @param namespace - Namespace to strip.
 * @returns The key without the `namespace.` prefix.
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

/** `key(name=value, …)`: the values a call wrote, without its tag renderers; the key alone without any. */
function echoValues(key: string, values: TranslationMockValues | undefined): string {
  const written =
    values === undefined ? [] : Object.entries(values).filter(([, value]) => !isFn(value));
  if (written.length === 0) return key;
  return `${key}(${written.map(([name, value]) => `${name}=${String(value)}`).join(", ")})`;
}

/** What every scope of one mock shares. */
interface MockSetup {
  readonly messages: Readonly<Record<string, string>> | undefined;
  readonly echo: boolean;
  readonly syntax: SyntaxAdapter;
  readonly locale: string;
  /** Mocks of namespace imports: a namespace scopes from its own root, whoever asks. */
  readonly handles: HandleScopes;
}

/**
 * Mocks of namespace imports, by namespace and subtree (`""` for none): one each, as `t.scope`. The
 * keys of each are relative to what the call names, so none has a prefix.
 */
type HandleScopes = WeakMap<object, Map<string, TranslationMock>>;

/** The mock of a namespace import (`handle`) below `subtree`, made once per setup. */
function mockOfHandle(
  setup: MockSetup,
  scopes: HandleScopes,
  handle: object,
  subtree: string | undefined,
): TranslationMock {
  let bySubtree = scopes.get(handle);
  if (bySubtree === undefined) {
    scopes.set(handle, (bySubtree = new Map<string, TranslationMock>()));
  }
  const key = subtree ?? "";
  let mock = bySubtree.get(key);
  if (mock === undefined) bySubtree.set(key, (mock = mockAt(setup, "")));
  return mock;
}

function mockAt(setup: MockSetup, prefix: string): TranslationMock {
  const { messages, echo, syntax, locale } = setup;
  const scopes = new Map<string, TranslationMock>();
  const exists = (path: string): boolean =>
    messages === undefined ? path.length > 0 : str(own(messages, path)) !== undefined;
  function translate(key: string, values?: TranslationMockPlainValues): string;
  function translate(input: unknown, values?: TranslationMockValues): string | readonly unknown[];
  function translate(input: unknown, values?: TranslationMockValues): string | readonly unknown[] {
    const key = keyOf(input);
    const path = key.length > 0 ? prefix + key : "";
    // As on `t`: values passed with a descriptor replace its params.
    const descriptorParams: unknown = isObj(input) ? own(input, "params") : undefined;
    const params = values ?? (isObj(descriptorParams) ? descriptorParams : undefined);
    const resolved =
      messages === undefined ? path : (syntax.resolveKey?.(path, locale, params, exists) ?? path);
    const fixture = messages === undefined ? undefined : str(own(messages, resolved));
    if (fixture === undefined) return echo ? echoValues(path, params) : path;
    try {
      return syntax.format(fixture, params, locale);
    } catch {
      // `t` reports a template the syntax rejects and falls back to the key.
      return path;
    }
  }
  return Object.assign(translate, {
    scope: (scope: string | Namespace, subtree?: string) => {
      if (typeof scope !== "string") return mockOfHandle(setup, setup.handles, scope, subtree);
      let child = scopes.get(scope);
      if (child === undefined) scopes.set(scope, (child = mockAt(setup, `${prefix}${scope}.`)));
      return child;
    },
    has: (input: unknown) => {
      const key = keyOf(input);
      return key.length > 0 && exists(prefix + key);
    },
    list: (input: unknown, values?: TranslationMockValues) => [translate(input, values)],
    map: (input: unknown, values?: unknown): unknown => {
      if (isFn(values)) return [];
      const key = keyOf(input);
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
      translate(`${keyOf(input)}.${String(value)}`, values),
  });
}

/**
 * A translator for component tests, in place of the one `useTranslations` / `getTranslations`
 * returns. Each call returns the fixture message for the key (relative to the translator's
 * namespace), formatted as `t` formats it, or the key itself, so tests assert on keys instead of
 * copy.
 *
 * @param options - Fixture `messages`, how values are written, and the `syntax` and `locale` that
 *   format fixtures.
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
  return mockAt(
    {
      messages: options.messages,
      echo: options.values === "echo",
      syntax: options.syntax ?? simpleSyntax,
      locale: options.locale ?? "en",
      handles: new WeakMap(),
    },
    "",
  );
}

/**
 * {@link createTranslationMock}, typed as the translator of `TCatalog`: the type a component's
 * `useTranslations(namespace)` returns, so a mock stands where the real translator goes and a test
 * that calls it with a key, a param or a tag the catalog lacks does not compile. `TCatalog` is the
 * catalog the translator reads, the namespace's own subtree for a scoped one
 * (`LookupPath<Catalog, Namespace>`), and `options.namespace` is that namespace, which keys are
 * relative to. The mock answers every member of the translator (call, `list`, `map`, `match`,
 * `scope`, `has`) with echoes, as {@link createTranslationMock} describes; only the catalog's type
 * is checked, its messages are never read. A mock typed for ICU (`TSyntaxId` `"icu"`) formats ICU
 * fixtures with `syntax: icuSyntax`.
 *
 * @param options - Fixture `messages`, the translator's `namespace`, how values are written, and
 *   the `syntax` and `locale` that format fixtures.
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
>(options: TranslationMockOptions = {}): TranslationFn<WordsOrCatalog<TCatalog>, TSyntaxId, TRich> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The mock implements every member of TranslationFn at runtime (call, list, map, match, scope, has); TCatalog only types the keys a test may pass
  return createTranslationMock(options) as unknown as TranslationFn<
    WordsOrCatalog<TCatalog>,
    TSyntaxId,
    TRich
  >;
}

/** A namespace's words (`typeof checkout`), or the catalog itself. */
export type WordsOrCatalog<TCatalog> = TCatalog extends Namespace<infer TWords> ? TWords : TCatalog;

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
  <TWords>(namespace: Namespace<TWords>): TranslationFn<TWords, TSyntaxId, TRich>;
  <TWords, const TSubtree extends ScopePaths<TWords>>(
    namespace: Namespace<TWords>,
    subtree: TSubtree,
  ): TranslationFn<LookupPath<TWords, TSubtree>, TSyntaxId, TRich>;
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

/**
 * The stand-in {@link createUseTranslationsMock} returns for a real `intl` instance: typed by its
 * catalog and syntax, and generic in the rich-text result, which the core instance does not carry.
 * It fits the hook it stands in for (a React app's, whose `t` renders to `ReactNode`) without type
 * arguments, wherever it goes; called directly, its translator is a plain one (`never`).
 */
export interface IntlTranslationsHookMock<TCatalog, TSyntaxId extends string = "simple"> {
  <TWords, TRich = never>(namespace: Namespace<TWords>): TranslationFn<TWords, TSyntaxId, TRich>;
  <TWords, const TSubtree extends ScopePaths<TWords>, TRich = never>(
    namespace: Namespace<TWords>,
    subtree: TSubtree,
  ): TranslationFn<LookupPath<TWords, TSubtree>, TSyntaxId, TRich>;
  <TRich = never>(): TranslationFn<TCatalog, TSyntaxId, TRich>;
  <TScope extends ScopePaths<TCatalog>, TRich = never>(
    namespace: TScope,
  ): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId, TRich>;
  <TRich = never>(promise: Promise<unknown>): TranslationFn<TCatalog, TSyntaxId, TRich>;
  <TScope extends ScopePaths<TCatalog>, TRich = never>(
    namespace: TScope,
    promise: Promise<unknown>,
  ): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId, TRich>;
}

/**
 * What every `useTranslations` hook looks like, checked cheaply: called, it returns a translator
 * (something with `scope` and `has`). The hook's own type carries its catalog.
 */
export type TranslationsHookShape = (...args: never[]) => {
  readonly scope: (namespace: never) => unknown;
  readonly has: (key: never) => unknown;
};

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
  readonly intl?: { readonly t: TranslationFn<TCatalog, TSyntaxId> } | undefined;
}

/** A translator, real or mock, as {@link scoped} scopes it. */
interface ScopedTranslator {
  readonly scope: (namespace: never) => unknown;
}

/** The real translator of `namespace` (`t.scope(namespace, subtree)`), or `t` itself for none. */
function scoped(t: ScopedTranslator, namespace: unknown, subtree: string | undefined): unknown {
  if (namespace === "") return t;
  // A namespace arrives untyped here; the hook's overloads typed it at the call site.
  return Reflect.apply(t.scope, t, subtree === undefined ? [namespace] : [namespace, subtree]);
}

/**
 * A stand-in for an app's bound `useTranslations` hook, typed by its catalog: a
 * `vi.mock(import("./i18n"), …)` factory that returns it is checked against the real hook, and so
 * is every call a test makes. A call echoes keys relative to the hook's namespace, as
 * {@link createTranslationMock} with that `namespace` does, or to its subtree when the hook names
 * one: `useTranslations(checkout, "payment")("card")` echoes `card`. Each namespace gets one mock for the
 * life of the hook, so `t` keeps its identity between renders as the real hook's does.
 *
 * Where the place it goes names the hook (a `vi.mock` factory's `useTranslations`, an annotated
 * variable), the mock takes that hook's own type: TS then neither infers a catalog from the hook's
 * overloads nor compares two hook types, which costs thousands of instantiations a factory. A hook
 * that is not a translations hook still fails, at the constraint.
 *
 * @param options - Fixture `messages` (keyed by path relative to each call's namespace, or its subtree) and how
 *   values are written; a `namespace` here is ignored, since each call names its own. A real
 *   `intl` instance takes the form below, typed by its catalog.
 * @returns The mocked hook.
 * @example
 * ```ts
 * vi.mock(import("@/i18n/adapter"), async (importOriginal) => ({
 *   ...(await importOriginal()),
 *   useTranslations: createUseTranslationsMock({ values: "echo" }),
 * }));
 * ```
 */
export function createUseTranslationsMock<
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- Read from where the mock goes: the hook's own type, with nothing to infer through
  THook extends TranslationsHookShape = TranslationsHookMock<unknown>,
>(options?: TranslationMockOptions & { readonly intl?: undefined }): THook;
/**
 * The same stand-in answering with a real `intl` instance's messages, typed by its catalog and
 * syntax. It fits the hook it stands in for with no type arguments, rich-text type included (a
 * React hook's `ReactNode`), even when it is stored before it goes there.
 *
 * @param options - The real `intl` instance (`i18n.forLocale("en")`), whose `t` answers each
 *   namespace through `t.scope(namespace)`.
 * @returns The mocked hook.
 * @example
 * ```ts
 * const hooks = { en: createUseTranslationsMock({ intl: i18n.forLocale("en") }) };
 * vi.mock(import("@/i18n"), () => ({ useTranslations: hooks.en }));
 * ```
 */
export function createUseTranslationsMock<TCatalog, TSyntaxId extends string = "simple">(
  options: TranslationMockOptions & {
    readonly intl: { readonly t: TranslationFn<TCatalog, TSyntaxId> };
  },
): IntlTranslationsHookMock<TCatalog, TSyntaxId>;
/**
 * The same stand-in, typed by the catalog, syntax and rich-result type you name. An `intl` option
 * takes this form too when you name all three: its instance must be of the same catalog.
 *
 * @param options - Fixture `messages` and how values are written, or a real `intl` instance.
 * @returns The mocked hook.
 * @example
 * ```ts
 * const useTranslations = createUseTranslationsMock<Catalog, "icu", ReactNode>({ intl });
 * ```
 */
export function createUseTranslationsMock<
  TCatalog,
  TSyntaxId extends string = "simple",
  TRich = never,
>(
  options?: TranslationsHookMockOptions<TCatalog, TSyntaxId>,
): TranslationsHookMock<TCatalog, TSyntaxId, TRich>;
export function createUseTranslationsMock(
  options: TranslationsHookMockOptions<unknown, string> = {},
): unknown {
  const byNamespace = new Map<string, unknown>();
  const real = options.intl?.t;
  // Echoes of every namespace import share one root mock: each scopes from its own root.
  let root: ScopedTranslator | undefined;
  const hook = (scope?: unknown, subtreeOrPromise?: unknown): unknown => {
    // A namespace import (an object, where a name is a string): `t.scope` keeps one translator each.
    if (isObj(scope) || isFn(scope)) {
      const subtree = typeof subtreeOrPromise === "string" ? subtreeOrPromise : undefined;
      root ??= real ?? createTranslationMock({ ...options, namespace: undefined });
      return scoped(root, scope, subtree);
    }
    const namespace = typeof scope === "string" ? scope : "";
    const cached = byNamespace.get(namespace);
    if (cached !== undefined) return cached;
    const mock =
      real === undefined
        ? createTranslationMock({ ...options, namespace })
        : scoped(real, namespace, undefined);
    byNamespace.set(namespace, mock);
    return mock;
  };
  return hook;
}

/**
 * The stand-in {@link createUseLocaleMock} returns: `[locale, setLocale]` typed by `TLocale`. It has
 * two signatures so that it fits the unbound `useLocale<TLocale>()` of
 * `@typedintl/core/providers/react` (and `/next`), whose caller names any locale type: TypeScript
 * compares a type of several signatures with a generic one whatever its type parameter is. A bound
 * hook names its locales, so a mock of other ones does not fit it.
 */
export interface UseLocaleMock<TLocale extends string> {
  (): readonly [TLocale, (locale: TLocale) => Promise<void>];
  (this: void): readonly [TLocale, (locale: TLocale) => Promise<void>];
}

/**
 * The locales a mock takes: those of the bound hook it goes in or of its type argument. An unbound
 * hook says `string` there, which is the registered ones.
 */
type MockedLocale<TLocale extends string> = string extends TLocale ? RegisteredLocale : TLocale;

/**
/**
 * A stand-in for an app's `useLocale` hook: the `[locale, setLocale]` tuple. `setLocale` resolves at
 * once and calls `onChange` when given; the tuple keeps its identity between calls while the locale
 * is the same, as the real hook's does. It fits the unbound `useLocale<TLocale>()` as well as a
 * bound hook (`createReactIntl`, `defineI18n`, `createNextIntl`).
 *
 * `locale` and `onChange` are typed by the locales of the bound hook it goes in, else by the
 * registered ones. An app that augments no `Register` names its own where nothing says them (a mock
 * stored first, or for the unbound hook): `createUseLocaleMock<Locale>("en")`.
 *
 * @param locale - The locale the hook answers, or a function that answers it: the hook calls it
 *   each time a component calls the hook, so a test can change the locale while it runs.
 * @param onChange - Called with each locale the component asks for.
 * @returns The mocked hook.
 * @example
 * ```ts
 * vi.mock(import("@typedintl/core/providers/react"), async (importOriginal) => ({
 *   ...(await importOriginal()),
 *   useLocale: createUseLocaleMock("en"),
 * }));
 * ```
 * @example A locale the test changes while it runs: a function, read at each call of the hook.
 * ```ts
 * const state = vi.hoisted((): { locale: Locale } => ({ locale: "en" }));
 * vi.mock(import("@typedintl/core/providers/react"), async (importOriginal) => {
 *   const { createUseLocaleMock } = await import("@typedintl/core/testing");
 *   return { ...(await importOriginal()), useLocale: createUseLocaleMock<Locale>(() => state.locale) };
 * });
 * // In a test: state.locale = "th", then render again.
 * ```
 */
export function createUseLocaleMock<TLocale extends string = RegisteredLocale>(
  locale: NoInfer<MockedLocale<TLocale>> | (() => NoInfer<MockedLocale<TLocale>>),
  onChange?: (locale: MockedLocale<TLocale>) => void,
): UseLocaleMock<MockedLocale<TLocale>>;
// For an unbound hook named by an annotation: TypeScript reads `TLocale` above as that hook's own
// type parameter, which no locale is assignable to, and takes this one.
export function createUseLocaleMock(
  locale: RegisteredLocale | (() => RegisteredLocale),
  onChange?: (locale: RegisteredLocale) => void,
): UseLocaleMock<RegisteredLocale>;
export function createUseLocaleMock<TLocale extends string>(
  locale: TLocale | (() => TLocale),
  onChange?: (locale: TLocale) => void,
): UseLocaleMock<TLocale> {
  const setLocale = (next: TLocale): Promise<void> => {
    onChange?.(next);
    return Promise.resolve();
  };
  let tuple: readonly [TLocale, typeof setLocale] | undefined;
  return () => {
    const current = typeof locale === "function" ? locale() : locale;
    if (tuple?.[0] !== current) tuple = [current, setLocale] as const;
    return tuple;
  };
}
