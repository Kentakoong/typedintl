"use client";

import { isFn, isObj } from "@typedintl/shared";
import * as React from "react";
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  CatalogSource,
  DefineI18nOptions,
  ErrorBindingLike,
  ErrorsNamespaceRequirement,
  ErrorsRequirement,
  I18n,
  I18nConfig,
  RegistryOfBinding,
  ResolvedDefault,
  ResolvedLocale,
  ResolvedSyntax,
  SyntaxRequirement,
} from "../../core/define-types.js";
import { defineI18n as defineCoreI18n } from "../../core/define.js";
import { errorBindingOf } from "../../core/error-binding.js";
import type {
  CatalogObject,
  InferSyntaxParams,
  IntlInstance,
  LeafPaths,
  LookupPath,
  MessageDescriptor,
  Namespace,
  ParamsArgs,
  RegisteredCatalog,
  RegisteredLocale,
  RegisteredSyntax,
  ScopePaths,
  TranslationFn,
} from "../../core/index.js";
import type { SyntaxAdapter } from "../../core/types.js";
import type { ErrorClient } from "../../errors/client-types.js";
import type { ErrorRegistry } from "../../errors/registry/types.js";
import {
  reportRejection,
  retypeAtBoundary,
  toReactTranslationFn,
  type ErasedIntl,
  type ErasedReactTranslationFn,
} from "./internal.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;
/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/** Translation function whose rich-text results are rendered to a `ReactNode`. */
export type ReactTranslationFn<TCatalog, TSyntaxId extends string = "simple"> = TranslationFn<
  TCatalog,
  TSyntaxId,
  ReactNode
>;

/** Records the namespaces a render uses: `createNamespaceSet()` from `@typedintl/core/namespace`. */
export interface NamespaceRecorder {
  /** Called with the rendered locale for each `useTranslations(namespace)`. */
  readonly record: (locale: string, namespace: string) => void;
}

/** Value carried by {@link IntlContext}. Generics are erased at the context boundary. */
export interface IntlContextValue {
  /** The intl instance provided by the nearest `<IntlProvider>`. */
  readonly intl: ErasedIntl;
  /** Fixed "current time" for `useNow()`, so server and client render the same date. */
  readonly now?: Date | number | undefined;
  /** The request's namespace set, when the provider was given one. */
  readonly namespaceSet?: NamespaceRecorder | undefined;
}

/** Where the realm keeps the context (`Symbol.for`: the same key in every copy of the package). */
const CONTEXT_SLOT = Symbol.for("typedintl.intlContext");

interface ContextSlot {
  readonly context: React.Context<IntlContextValue | null>;
  /** The copy of React that made it: a context works only with its own React. */
  readonly react: unknown;
  readonly version: string;
}

/**
 * The realm's one context: two copies of `@typedintl/core` (a dependency that bundles its own, a
 * second version in `node_modules`) share it, so hooks of one find the provider of the other. In
 * development, two versions log a warning: their provider and hooks may not agree.
 */
function sharedContext(): React.Context<IntlContextValue | null> {
  const realm: Record<symbol, ContextSlot | undefined> = globalThis;
  const found = realm[CONTEXT_SLOT];
  if (found?.react === createContext) {
    // The guard of the development param check (`createFormats`, core/intl.ts): a Vite dev
    // browser warns too, Deno never reads its environment, and production builds drop it.
    if (
      ((typeof process === "object" && typeof Deno !== "object") ||
        typeof __TYPEDINTL_DEV__ === "boolean") &&
      process.env.NODE_ENV !== "production" &&
      found.version !== __TYPEDINTL_VERSION__
    ) {
      console.warn(
        `[typedintl] Two versions of @typedintl/core are loaded (${found.version} and ${__TYPEDINTL_VERSION__}); they share one React context, but install one version so they agree.`,
      );
    }
    return found.context;
  }
  const context = createContext<IntlContextValue | null>(null);
  realm[CONTEXT_SLOT] ??= { context, react: createContext, version: __TYPEDINTL_VERSION__ };
  return context;
}

/**
 * React context holding the active intl instance, one per realm (shared by every copy of
 * `@typedintl/core` that uses the same React). Prefer the hooks over reading it directly.
 */
export const IntlContext: React.Context<IntlContextValue | null> = /*#__PURE__*/ sharedContext();

/** Props for {@link IntlProvider}. */
export interface IntlProviderProps<
  TCatalog = CatalogObject,
  TLocale extends string = string,
  TSyntaxId extends string = "simple",
> {
  /** The intl instance (from `createIntl`) whose translations and locale descendants use. */
  readonly intl: IntlInstance<TCatalog, TLocale, TSyntaxId>;
  /**
   * Controlled locale. When it differs from `intl.getLocale()`, the subtree renders in it right
   * away (also on the server) and the provider calls `intl.setLocale(locale)` after mount; load
   * failures are reported, never thrown. A lazily loaded catalog must be preloaded for the
   * server render; until it loads, missing keys fall back along the chain.
   */
  readonly locale?: TLocale | undefined;
  /**
   * Fixed "current time" returned by `useNow()` (without `updateInterval`). Pass the
   * server's request time to keep relative dates hydration-safe.
   */
  readonly now?: Date | number | undefined;
  /**
   * IANA time zone of dates formatted in messages (ICU `{d, date}`, i18next `datetime`), over
   * the instance's `timeZone`. Pass the same zone on the server and in the browser so dates
   * hydrate without a mismatch.
   */
  readonly timeZone?: string | undefined;
  /**
   * The request's `createNamespaceSet()` (namespaces, server rendering): each
   * `useTranslations(namespace)` below records its namespace on it (`set.record(locale, name)`),
   * so the page sends what this request rendered with, and nothing another request did.
   */
  readonly namespaceSet?: NamespaceRecorder | undefined;
  /** The subtree that can use the translation hooks. */
  readonly children?: ReactNode;
}

/** Props for {@link T}: either a typed catalog `id` or a pre-built message descriptor `msg`. */
export type TProps<
  TCatalog = RegisteredCatalog,
  TKey extends LeafPaths<TCatalog> = LeafPaths<TCatalog>,
  TSyntaxId extends string = RegisteredSyntax,
> =
  | {
      /** A message descriptor created with `msg()`; it carries its own params. */
      readonly msg: MessageDescriptor<string, unknown>;
      /** Not allowed together with `msg`. */
      readonly id?: never;
      /**
       * Params used instead of the descriptor's: they replace its params as a whole (no merge), as
       * `t(descriptor, params)` does. Omit to use the descriptor's own.
       */
      readonly params?: Record<string, unknown> | undefined;
    }
  | ({
      /** Catalog key to translate. */
      readonly id: TKey;
      /** Not allowed together with `id`. */
      readonly msg?: never;
    } & TParamsProp<InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TKey> & string>>);

/** `params` is required exactly when the message has required params. */
type TParamsProp<TParams> =
  ParamsArgs<TParams> extends readonly [params: infer TRequired]
    ? {
        /** Message params (interpolations and rich-text tag renderers). */
        readonly params: TRequired;
      }
    : {
        /** Message params (interpolations and rich-text tag renderers). */
        readonly params?: TParams | undefined;
      };

/** Options for {@link useNow}. */
export interface UseNowOptions {
  /** Re-render with a fresh `Date` every `updateInterval` milliseconds. Omit or 0 to disable. */
  readonly updateInterval?: number | undefined;
}

/**
 * One React wrapper per core translator and snapshot, shared by every consumer: a page with many
 * `useTranslations("ns")` consumers built one wrapper (a function and five closures) per mount.
 */
const wrappers = new WeakMap<
  object,
  { readonly snapshot: number; readonly fn: ErasedReactTranslationFn }
>();
const sharedReactT = (core: object, snapshot: number): ErasedReactTranslationFn => {
  const found = wrappers.get(core);
  if (found?.snapshot === snapshot) return found.fn;
  const fn = toReactTranslationFn(core);
  wrappers.set(core, { snapshot, fn });
  return fn;
};

const useIntlContext = (): IntlContextValue => {
  const context = useContext(IntlContext);
  if (!context) throw new Error("[typedintl] Missing <IntlProvider>");
  return context;
};

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (isObj(value) || isFn(value)) && isFn(Reflect.get(value, "then"));

/** React 19 `use(promise)`; React 18 has none, and a promise could not suspend there. */
function use(promise: object): unknown {
  const candidate: unknown = "use" in React ? React.use : undefined;
  if (!isFn(candidate)) {
    // Also thrown for a namespace that has not loaded (`useTranslations(namespace)`).
    throw new Error(
      "[typedintl] useTranslations needs React 19 to wait for a promise or an unloaded " +
        "namespace (on React 18, preload it)",
    );
  }
  return candidate(promise);
}

/**
 * Wait for `loading` (a promise while the namespace loads). A loaded namespace passes nothing to
 * `use()`: under `act`, React treats a render that passes any thenable to `use()` as one that
 * waits, even a settled one, and a render that time slicing cut short (a transition or a deferred
 * value, with a test's fake clock moved on) then never finishes. React's development check for a
 * component that suspended with `use()` and finished without it does not fire here: the tests in
 * `react-use.test.tsx` render each way a namespace loads and fail on any React warning.
 */
function useNamespaceWait(loading: unknown): void {
  if (isThenable(loading)) use(loading);
}

/**
 * Same well-known symbol as `namespace/runtime.ts`: `intl[ENSURE_NAMESPACE](namespace)` returns a promise
 * while a namespace (`@typedintl/core/namespace`) holding `namespace` still has to load.
 */
const ENSURE_NAMESPACE = Symbol.for("typedintl.ensure");
/**
 * Same well-known symbol as `namespace/runtime.ts`: `intl[RETAIN_NAMESPACE](namespace)` marks a namespace
 * a mounted `useTranslations` reads (`""`: unscoped), until the function it returns is called; a
 * locale switch loads those first.
 */
const RETAIN_NAMESPACE = Symbol.for("typedintl.retain");
/** Same well-known symbol as `core/intl.ts`: the key a namespace value reads under. */
const NAMESPACE_KEY = Symbol.for("typedintl.namespaceKey");

/** The key a namespace value reads under on `intl` (its id); `""` for no namespace. */
function namespaceKeyOf(intl: object, namespace: unknown): string {
  if (namespace === undefined || namespace === null) return "";
  const keyOf: unknown = Reflect.get(intl, NAMESPACE_KEY);
  return isFn(keyOf) ? String(Reflect.apply(keyOf, intl, [namespace])) : "";
}

const toDate = (value: Date | number | undefined): Date =>
  value instanceof Date ? value : new Date(value ?? Date.now());

/** Same well-known symbol as `core/intl.ts`: returns the instance's sibling pinned to a locale. */
const PIN_LOCALE = Symbol.for("typedintl.pinLocale");

/** Same well-known symbol as `core/intl.ts`: returns the instance's sibling in a time zone. */
const WITH_TIME_ZONE = Symbol.for("typedintl.withTimeZone");

/** `intl`'s sibling instance formatting dates in `timeZone`, or `intl` itself. */
const withTimeZone = (intl: ErasedIntl, timeZone: string | undefined): ErasedIntl => {
  const zone: unknown = timeZone === undefined ? undefined : Reflect.get(intl, WITH_TIME_ZONE);
  return isFn(zone) ? retypeAtBoundary<ErasedIntl>(zone(timeZone)) : intl;
};

/**
 * Same well-known symbol as `namespace/runtime.ts`: `intl[PREPARE_LOCALE](locale)` starts loading
 * what a switch to `locale` loads, without switching.
 */
const PREPARE_LOCALE = Symbol.for("typedintl.prepareLocale");

const prepareLocale = (intl: object, locale: string | undefined): void => {
  const prepare: unknown = Reflect.get(intl, PREPARE_LOCALE);
  if (isFn(prepare) && locale !== undefined) prepare(locale);
};

/** `intl`'s sibling instance fixed to `locale` (sharing its catalogs), or `undefined`. */
const pinLocale = (intl: object, locale: string): ErasedIntl | undefined => {
  const pin: unknown = Reflect.get(intl, PIN_LOCALE);
  return isFn(pin) ? retypeAtBoundary<ErasedIntl | undefined>(pin(locale)) : undefined;
};

/**
 * Provide an intl instance to a React subtree.
 *
 * With a controlled `locale` that differs from the instance's, the subtree renders in `locale`
 * from the first render (including server rendering and hydration) through a locale-pinned view
 * of the instance; after mount the instance itself is switched with `setLocale`, without a flash.
 *
 * @param props - See {@link IntlProviderProps}.
 * @returns The provider element.
 * @example
 * ```tsx
 * const intl = createIntl({ defaultLocale: "en", locales: { en, fr } });
 * <IntlProvider intl={intl} locale={params.locale}>
 *   <App />
 * </IntlProvider>
 * ```
 */
export function IntlProvider<
  TCatalog = CatalogObject,
  TLocale extends string = string,
  TSyntaxId extends string = "simple",
>(props: IntlProviderProps<TCatalog, TLocale, TSyntaxId>): ReactNode {
  const { intl, locale, now, timeZone, namespaceSet, children } = props;
  const erased = retypeAtBoundary<ErasedIntl>(intl);
  const active = useSyncExternalStore(intl.subscribe, intl.getLocale, intl.getLocale);
  const wanted = locale !== undefined && locale.length > 0 ? locale : undefined;
  // Once the instance has reached the controlled locale, stop pinning: a later `setLocale()`
  // (e.g. from `useLocale()`) then takes effect until the `locale` prop changes again.
  const [synced, setSynced] = useState<string | undefined>(undefined);
  if (wanted !== undefined && wanted === active && synced !== wanted) setSynced(wanted);
  const pinned =
    wanted !== undefined && wanted !== active && wanted !== synced
      ? pinLocale(intl, wanted)
      : undefined;
  // A new locale (a link to another locale's URL) renders before the switch after mount: start
  // its words now (namespaces), so the subtree's render joins those loads.
  if (pinned !== undefined) prepareLocale(intl, wanted);
  useEffect(() => {
    if (wanted !== undefined && wanted !== intl.getLocale()) {
      reportRejection(intl.setLocale(wanted));
    }
  }, [intl, wanted]);
  // Stable value: consumers re-render only when the instance or `now` actually changes.
  // Views are cached by the instance, so this is stable across renders.
  const provided = withTimeZone(pinned ?? erased, timeZone);
  const value = useMemo(
    (): IntlContextValue => ({ intl: provided, now, namespaceSet }),
    [provided, now, namespaceSet],
  );
  return createElement(IntlContext.Provider, { value }, children);
}

/**
 * Read the translation function for the nearest `<IntlProvider>`.
 *
 * The returned function keeps its identity across unrelated re-renders and changes only
 * when its output can change (locale switch, namespace loaded), so it is safe in
 * dependency arrays and as a prop to memoized children.
 *
 * With namespaces (`@typedintl/core/namespace`), a namespace that has not loaded for the
 * rendered locale suspends the component until it has (requires React 19): preload it in the
 * route (`i18n.preload(locale, { namespaces: [checkout] })`) to skip the wait.
 *
 * Pass a namespace to scope keys, and/or a promise (e.g. from `intl.loadNamespace()`) to
 * suspend until it settles (requires React 19 `use`).
 *
 * @param namespace - Optional key prefix, or a promise resolving to one.
 * @param promise - Optional promise to suspend on before translating.
 * @returns A typed `t` function whose rich-text results render as `ReactNode`.
 * @example
 * ```tsx
 * const t = useTranslations(); // keys typed by `Register` when it is augmented
 * const tEn = useTranslations<typeof en>(); // or pass the catalog explicitly
 * const tAuth = useTranslations<typeof en, "simple", "auth">("auth");
 * return <h1>{tEn("greeting", { name: "Ada" })} {tAuth("title")}</h1>;
 * ```
 */
export function useTranslations<TWords, TSyntaxId extends string = RegisteredSyntax>(
  namespace: Namespace<TWords>,
): ReactTranslationFn<TWords, TSyntaxId>;
/**
 * Read the translation function over a namespace's words below `subtree`.
 *
 * @param namespace - The namespace.
 * @param subtree - A dotted path inside it, e.g. `"payment.card"`.
 * @returns A `t` function typed against that part of the namespace.
 * @example
 * ```tsx
 * const t = useTranslations(checkout, "payment.card");
 * ```
 */
export function useTranslations<
  TWords,
  const TSubtree extends ScopePaths<TWords>,
  TSyntaxId extends string = RegisteredSyntax,
>(
  namespace: Namespace<TWords>,
  subtree: TSubtree,
): ReactTranslationFn<LookupPath<TWords, TSubtree>, TSyntaxId>;
export function useTranslations<
  TCatalog = RegisteredCatalog,
  TSyntaxId extends string = RegisteredSyntax,
>(): ReactTranslationFn<TCatalog, TSyntaxId>;
/**
 * Read the translation function scoped to `namespace` (keys are relative to it).
 *
 * @param namespace - Key prefix, e.g. `"auth"`.
 * @returns A `t` function typed against the scoped part of the catalog.
 * @example
 * ```tsx
 * const t = useTranslations("auth"); // typed when `Register` is augmented
 * return <h1>{t("title")}</h1>;
 * ```
 */
export function useTranslations<
  TCatalog = RegisteredCatalog,
  TSyntaxId extends string = RegisteredSyntax,
  const TScope extends ScopePaths<TCatalog> = ScopePaths<TCatalog>,
>(namespace: TScope): ReactTranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>;
/**
 * Suspend until `promise` settles (React 19 `use`), then read the translation function.
 *
 * @param promise - Typically `intl.loadNamespace(...)`.
 * @returns A typed `t` function for the whole catalog.
 * @example
 * ```tsx
 * const t = useTranslations(intl.loadNamespace("settings"));
 * ```
 */
export function useTranslations<
  TCatalog = RegisteredCatalog,
  TSyntaxId extends string = RegisteredSyntax,
>(promise: Promise<unknown>): ReactTranslationFn<TCatalog, TSyntaxId>;
/**
 * Suspend until `promise` settles (React 19 `use`), then read the translation function
 * scoped to `namespace`.
 *
 * @param namespace - Key prefix, e.g. `"settings"`.
 * @param promise - Typically `intl.loadNamespace(namespace)`.
 * @returns A `t` function typed against the scoped part of the catalog.
 * @example
 * ```tsx
 * const t = useTranslations("settings", intl.loadNamespace("settings"));
 * ```
 */
export function useTranslations<
  TCatalog = RegisteredCatalog,
  TSyntaxId extends string = RegisteredSyntax,
  const TScope extends ScopePaths<TCatalog> = ScopePaths<TCatalog>,
>(
  namespace: TScope,
  promise: Promise<unknown>,
): ReactTranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>;
export function useTranslations(
  namespaceOrPromise?: unknown,
  pendingOrSubtree?: Promise<unknown> | string,
): ErasedReactTranslationFn {
  const { intl, namespaceSet } = useIntlContext();
  // Bumps on every change visible to t(): locale switch or namespace loaded.
  const snapshot = useSyncExternalStore(intl.subscribe, intl.getSnapshot, intl.getSnapshot);
  const scope: unknown = isThenable(namespaceOrPromise)
    ? use(namespaceOrPromise)
    : namespaceOrPromise;
  const pending = typeof pendingOrSubtree === "string" ? undefined : pendingOrSubtree;
  // `""`: no namespace. A namespace value reads under its key (its id).
  const namespace = typeof scope === "string" ? scope : namespaceKeyOf(intl, scope);
  const subtree = typeof pendingOrSubtree === "string" ? pendingOrSubtree : "";
  const retain: unknown = Reflect.get(intl, RETAIN_NAMESPACE);
  useEffect(() => {
    const release: unknown = isFn(retain) ? retain(namespace) : undefined;
    if (!isFn(release)) return undefined;
    return () => {
      release();
    };
  }, [retain, namespace]);
  // Wait for `pending`, else (namespaces) for the namespace when it has not loaded: it loads
  // now if no route preloaded it.
  const ensure: unknown = namespace && Reflect.get(intl, ENSURE_NAMESPACE);
  const loading: unknown = pending ?? (isFn(ensure) ? ensure(namespace) : 0);
  useNamespaceWait(loading);
  // Rendered with it: the request's set sends it with the page (loaded now or earlier).
  if (namespace) namespaceSet?.record(intl.getLocale(), namespace);
  // `snapshot` is a deliberate extra dependency: `intl.t` itself is stable, but its output
  // changes on locale switch / namespace load, so a new identity is what lets memoized
  // children (and effects depending on `t`) update. Otherwise the identity stays stable.
  const path = subtree ? `${namespace}.${subtree}` : namespace;
  return useMemo(
    () => sharedReactT(path ? intl.t.scope(path) : intl.t, snapshot),
    [intl, path, snapshot],
  );
}

/**
 * Read the active locale and a setter that switches it (loading its catalog if needed).
 *
 * The tuple and setter are referentially stable until the locale changes.
 *
 * @returns `[locale, setLocale]`.
 * @example
 * ```tsx
 * const [locale, setLocale] = useLocale<"en" | "fr">();
 * <button onClick={() => setLocale(locale === "en" ? "fr" : "en")}>{locale}</button>
 * ```
 */
export function useLocale<TLocale extends string = RegisteredLocale>(): readonly [
  TLocale,
  (locale: TLocale) => Promise<void>,
] {
  const { intl } = useIntlContext();
  const locale = useSyncExternalStore(intl.subscribe, intl.getLocale, intl.getLocale);
  const setLocale = useCallback((next: TLocale) => intl.setLocale(next), [intl]);
  return useMemo(
    () => [retypeAtBoundary<TLocale>(locale), setLocale] as const,
    [locale, setLocale],
  );
}

/**
 * Render one translated message as a component.
 *
 * Without type arguments, `id` is checked against the catalog in {@link Register} (any string
 * when nothing is registered). Pass the catalog explicitly to check against another one.
 *
 * @param props - A typed catalog `id` (plus `params` when required) or a `msg` descriptor.
 * @returns The translated text, or a `Fragment` for rich text.
 * @example
 * ```tsx
 * <T id="greeting" params={{ name: "Ada" }} /> // typed when `Register` is augmented
 * <T<typeof en, "greeting"> id="greeting" params={{ name: "Ada" }} />
 * <T msg={msg("auth.title")} />
 * ```
 */
// oxlint-disable-next-line id-length -- `T` is the public component name
export function T<TKey extends LeafPaths<RegisteredCatalog> = LeafPaths<RegisteredCatalog>>(
  props: TProps<RegisteredCatalog, TKey>,
): ReactNode;
/**
 * Render one translated message, checked against an explicit catalog and syntax.
 *
 * @param props - A typed catalog `id` (plus `params` when required) or a `msg` descriptor.
 * @returns The translated text, or a `Fragment` for rich text.
 */
// oxlint-disable-next-line id-length -- `T` is the public component name
export function T<
  TCatalog = RegisteredCatalog,
  TKey extends LeafPaths<TCatalog> = LeafPaths<TCatalog>,
  TSyntaxId extends string = RegisteredSyntax,
>(props: TProps<TCatalog, TKey, TSyntaxId>): ReactNode;
// oxlint-disable-next-line id-length -- `T` is the public component name
export function T(props: TProps<CatalogObject, string, string>): ReactNode {
  const translate =
    retypeAtBoundary<(key: unknown, params: unknown) => ReactNode>(useTranslations());
  return translate(props.msg ?? props.id, props.params);
}

/**
 * Run a callback after each change of the rendered locale, once it is committed (not on mount,
 * and not on namespace loads). The latest callback is always used; it does not need to be memoized.
 *
 * @param callback - Receives the new locale.
 * @example
 * ```tsx
 * useOnLocaleChange((locale) => {
 *   document.documentElement.lang = locale;
 * });
 * ```
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- Generic lets callers narrow subscribed locale type
export function useOnLocaleChange<TLocale extends string = RegisteredLocale>(
  callback: (locale: TLocale) => void,
): void {
  const { intl } = useIntlContext();
  // The rendered locale, which also changes when `<IntlProvider locale>` pins a new one.
  const locale = useSyncExternalStore(intl.subscribe, intl.getLocale, intl.getLocale);
  const callbackRef = useRef(callback);
  const previousRef = useRef(locale);
  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);
  useEffect(() => {
    if (locale !== previousRef.current) {
      previousRef.current = locale;
      callbackRef.current(retypeAtBoundary<TLocale>(locale));
    }
  }, [locale]);
}

/**
 * Read the current time for relative-date formatting.
 *
 * Without `updateInterval`, returns the provider's `now` (hydration-safe) or the mount time.
 * With it, re-renders on that interval with a fresh `Date`.
 *
 * @param options - See {@link UseNowOptions}.
 * @returns The current `Date`.
 * @example
 * ```tsx
 * const now = useNow({ updateInterval: 60_000 });
 * ```
 */
export function useNow(options?: UseNowOptions): Date {
  const context = useContext(IntlContext);
  const updateInterval = options?.updateInterval;
  const provided = context?.now;
  // One `Date` per provided value (a numeric `now` made a new one on every render), else the mount
  // time.
  const fixed = useMemo(() => toDate(provided), [provided]);
  const [now, setNow] = useState(fixed);
  useEffect(() => {
    // `undefined`, 0 (and NaN, which `setInterval` would run as 0) disable it.
    if (!(updateInterval !== undefined && updateInterval > 0)) return undefined;
    const intervalId = setInterval(() => {
      setNow(new Date());
    }, updateInterval);
    return () => {
      clearInterval(intervalId);
    };
  }, [updateInterval]);
  return updateInterval !== undefined && updateInterval > 0 ? now : fixed;
}

/** Hooks and components bound to one intl instance's catalog, locale, and syntax types. */
export interface ReactIntl<TCatalog, TLocale extends string, TSyntaxId extends string = "simple"> {
  /** {@link IntlProvider} with `intl` pre-bound. */
  readonly IntlProvider: (
    props: Omit<IntlProviderProps<TCatalog, TLocale, TSyntaxId>, "intl">,
  ) => ReactNode;
  /** {@link useTranslations} typed against the bound catalog. */
  readonly useTranslations: {
    <TWords>(namespace: Namespace<TWords>): ReactTranslationFn<TWords, TSyntaxId>;
    <TWords, const TSubtree extends ScopePaths<TWords>>(
      namespace: Namespace<TWords>,
      subtree: TSubtree,
    ): ReactTranslationFn<LookupPath<TWords, TSubtree>, TSyntaxId>;
    (): ReactTranslationFn<TCatalog, TSyntaxId>;
    <TScope extends ScopePaths<TCatalog>>(
      namespace: TScope,
    ): ReactTranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>;
    (promise: Promise<unknown>): ReactTranslationFn<TCatalog, TSyntaxId>;
    <TScope extends ScopePaths<TCatalog>>(
      namespace: TScope,
      promise: Promise<unknown>,
    ): ReactTranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>;
  };
  /** {@link useLocale} typed against the bound locales. */
  readonly useLocale: () => readonly [TLocale, (locale: TLocale) => Promise<void>];
  /** {@link T} typed against the bound catalog. */
  readonly T: <TKey extends LeafPaths<TCatalog>>(
    props: TProps<TCatalog, TKey, TSyntaxId>,
  ) => ReactNode;
  /** {@link useOnLocaleChange} typed against the bound locales. */
  readonly useOnLocaleChange: (callback: (locale: TLocale) => void) => void;
  /** {@link useNow}. */
  readonly useNow: (options?: UseNowOptions) => Date;
}

/**
 * Bind the React hooks and components to `intl` so keys, params, scopes, and locales are
 * typed without passing generics at every call site.
 *
 * @param intl - The intl instance from `createIntl`.
 * @returns Bound `IntlProvider`, `useTranslations`, `useLocale`, `T`, `useOnLocaleChange`, `useNow`.
 * @example
 * ```tsx
 * export const { IntlProvider, useTranslations, T } = createReactIntl(intl);
 * const t = useTranslations("auth"); // keys of `auth` only
 * ```
 */
export function createReactIntl<TCatalog, TLocale extends string, TSyntaxId extends string>(
  intl: IntlInstance<TCatalog, TLocale, TSyntaxId>,
): ReactIntl<TCatalog, TLocale, TSyntaxId> {
  return {
    IntlProvider: (props) =>
      createElement(IntlProvider<TCatalog, TLocale, TSyntaxId>, { ...props, intl }),
    useTranslations,
    useLocale,
    T,
    useOnLocaleChange,
    useNow,
  };
}

export type { AssertLocales, LocaleOf } from "../../core/define-types.js";
export { glob } from "../../core/glob.js";

/** `{ useErrorClient }` with an `errors` binding, else `unknown`. */
export type ReactErrorsPart<TRegistry> = [TRegistry] extends [never]
  ? unknown
  : TRegistry extends ErrorRegistry
    ? {
        /**
         * The error client of the nearest `IntlProvider`'s instance. Re-renders on locale change
         * and returns a new client then, so memoized `present()` / `message()` results recompute.
         */
        readonly useErrorClient: () => ErrorClient<TRegistry>;
      }
    : unknown;

/**
 * What `defineI18n` returns from `"@typedintl/core/providers/react"`: the i18n object plus bound hooks
 * (and `useErrorClient` with an `errors` binding).
 */
export type ReactI18n<
  TCatalog,
  TLocale extends string,
  TDefault extends string,
  TSyntaxId extends string,
  TRegistry = never,
> = I18n<TCatalog, TLocale, TDefault, TSyntaxId, TRegistry> &
  ReactIntl<TCatalog, TLocale, TSyntaxId> &
  ReactErrorsPart<TRegistry>;

/** The part of an error client the hook reads. */
interface ReadyClient {
  readonly ready: boolean;
  preload(): Promise<void>;
  subscribe(this: void, listener: () => void): () => void;
}

const isReadyClient = (client: unknown): client is ReadyClient =>
  typeof client === "object" &&
  client !== null &&
  isFn(Reflect.get(client, "preload")) &&
  isFn(Reflect.get(client, "subscribe"));

/**
 * The load each binding started for a render: one promise (a suspended render loses its client,
 * so the client cannot hold it), so a settled one never suspends again and a failed load is not
 * tried again by every render.
 */
const attempts = new WeakMap<object, Promise<void>>();

/**
 * Makes a component render with the client's registry: it waits (suspends) for a registry given as
 * a loader, and renders again when it arrives. A load that failed is not waited for again: the
 * component renders the generic copy until a later `preload()` succeeds.
 *
 * @param binding - The binding the client came from.
 * @param client - The error client of a binding.
 * @returns `client`.
 */
/** @internal */
export function useReadyErrorClient(binding: object, client: unknown): unknown {
  const ready = isReadyClient(client) ? client : undefined;
  useSyncExternalStore(
    ready?.subscribe ?? NEVER,
    () => ready?.ready ?? true,
    () => ready?.ready ?? true,
  );
  let attempt = attempts.get(binding);
  if (attempt === undefined && ready !== undefined && !ready.ready) {
    attempt = ready.preload();
    attempts.set(binding, attempt);
  }
  // Called on every render once a load started, ready or not: a component that suspended in
  // `use()` must call it again when it finishes. A settled promise never suspends again.
  if (attempt !== undefined) use(attempt);
  return client;
}

const NEVER = (): (() => void) => () => undefined;

/** Error client of the context's instance, recreated when its locale changes. */
function useBoundErrorClient(binding: ErrorBindingLike): unknown {
  const { intl } = useIntlContext();
  const locale = useSyncExternalStore(intl.subscribe, intl.getLocale, intl.getLocale);
  // `locale` is a deliberate dependency: a new client per locale makes memoized renders recompute.
  return useReadyErrorClient(
    binding,
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies -- see above
    useMemo(() => binding.create(intl), [binding, intl, locale]),
  );
}

/**
 * Wait until the error namespaces' messages loaded, keep them loaded while mounted and record them
 * for the page, as `useTranslations(namespace)` does for one namespace.
 */
function useErrorNamespaces(values: readonly Namespace[]): void {
  const { intl, namespaceSet } = useIntlContext();
  // Re-render when a namespace loads or the locale changes.
  useSyncExternalStore(intl.subscribe, intl.getSnapshot, intl.getSnapshot);
  const keys = values.map((value) => namespaceKeyOf(intl, value)).filter(Boolean);
  const joined = keys.join("\n");
  const retain: unknown = Reflect.get(intl, RETAIN_NAMESPACE);
  useEffect(() => {
    if (!isFn(retain)) return undefined;
    // No namespace keys (none resolved): nothing to keep loaded.
    const releases: unknown[] = joined === "" ? [] : joined.split("\n").map((key) => retain(key));
    return () => {
      for (const release of releases) if (isFn(release)) release();
    };
  }, [retain, joined]);
  // Every namespace starts loading now; the render waits for the first one still loading.
  const ensure: unknown = Reflect.get(intl, ENSURE_NAMESPACE);
  const loading = isFn(ensure) ? keys.map((key): unknown => ensure(key)) : [];
  useNamespaceWait(loading.find((value) => isThenable(value)));
  for (const key of keys) namespaceSet?.record(intl.getLocale(), key);
}

/**
 * Bind the React hooks and components to a `defineI18n` result: the same object plus
 * `IntlProvider`, `useTranslations`, `useLocale`, `useOnLocaleChange`, `T` and `useNow` (and
 * `useErrorClient` with an `errors` binding), as `defineI18n` from this entry returns. This is how an
 * ICU app binds React to `defineI18n` from `"@typedintl/core/syntax/icu"`, which does not bundle the
 * simple syntax.
 *
 * @param i18n - A `defineI18n` result.
 * @returns The i18n object with bound React hooks and components.
 * @example
 * ```tsx
 * import { defineI18n } from "@typedintl/core/syntax/icu";
 * export const i18n = createReactI18n(defineI18n({ messages: { hi: "Hi {name}" } }));
 * export const { IntlProvider, useTranslations } = i18n;
 * ```
 */
export function createReactI18n<
  TCatalog,
  TLocale extends string,
  TDefault extends string,
  TSyntaxId extends string,
  TRegistry = never,
>(
  i18n: I18n<TCatalog, TLocale, TDefault, TSyntaxId, TRegistry>,
): ReactI18n<TCatalog, TLocale, TDefault, TSyntaxId, TRegistry> {
  const binding = errorBindingOf(i18n);
  const named = binding?.namespace;
  // The namespace values among the error namespaces (names need no loading here).
  const values = (Array.isArray(named) ? named : [named]).filter(
    (entry): entry is Namespace => entry !== undefined && typeof entry !== "string",
  );
  const errorHooks =
    binding === undefined
      ? {}
      : {
          useErrorClient:
            values.length === 0
              ? () => useBoundErrorClient(binding)
              : // Namespace values: wait until their messages loaded (and record them for the page).
                () => {
                  useErrorNamespaces(values);
                  return useBoundErrorClient(binding);
                },
        };
  return retypeAtBoundary({ ...i18n, ...createReactIntl(i18n.intl), ...errorHooks });
}

/**
 * `defineI18n` from `"@typedintl/core"` plus `IntlProvider`, `useTranslations`, `useLocale`,
 * `useOnLocaleChange`, `T` and `useNow` bound to the instance: fully typed, no `Register`. With
 * `errors: bindErrors(registry)` it also returns `errors` and `useErrorClient`.
 *
 * @param options - See `defineI18n` in `"@typedintl/core"`.
 * @returns The i18n object with bound React hooks and components.
 * @example
 * ```tsx
 * export const { IntlProvider, useTranslations, useLocale } = defineI18n({
 *   messages: { hello: "Hello, {name}!" },
 *   load: { de: { hello: "Hallo, {name}!" } },
 * });
 * ```
 */
export function defineI18n<
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- No keys on purpose: an app without messages types t by its namespaces
  const TCatalog extends CatalogObject = Record<never, never>,
  const TConfig extends I18nConfig | undefined = undefined,
  const TLocales extends readonly string[] = never,
  const TDefault extends string = never,
  const TLoad extends CatalogSource<TCatalog> = CatalogSource<TCatalog>,
  const TSyntax extends "simple" | SyntaxAdapter = never,
  const TErrors extends ErrorBindingLike = never,
>(
  options: DefineI18nOptions<TCatalog, TConfig, TLocales, TDefault, TLoad, TSyntax, TErrors> &
    SyntaxRequirement<TConfig, TSyntax> &
    ErrorsNamespaceRequirement<TConfig, TErrors> &
    ErrorsRequirement<TCatalog, TErrors, ResolvedSyntax<TConfig, TSyntax>>,
): ReactI18n<
  TCatalog,
  ResolvedLocale<TConfig, TLocales, TDefault, TLoad>,
  ResolvedDefault<TConfig, TLocales, TDefault>,
  ResolvedSyntax<TConfig, TSyntax>,
  RegistryOfBinding<TErrors>
> {
  return createReactI18n(
    defineCoreI18n<TCatalog, TConfig, TLocales, TDefault, TLoad, TSyntax, TErrors>(options),
  );
}
