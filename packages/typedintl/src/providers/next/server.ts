import { isFn } from "@typedintl/shared";
import * as React from "react";
import type { ReactNode } from "react";
import { createIntl, type SyntaxAdapter } from "../../core/index.js";
import {
  defineLocalizedRoutes,
  type DefineLocalizedRoutesConfig,
  type LocalizedRouteHelpers,
  type LocalizedRoutes,
  type PathnameEntry,
} from "../../seo/index.js";
import { getRequestLocale } from "../../server/context.js";
import type {
  IntlContext as ClientIntlContext,
  IntlProvider as ClientIntlProvider,
  T as ClientT,
  useLocale as ClientUseLocale,
  useNow as ClientUseNow,
  useOnLocaleChange as ClientUseOnLocaleChange,
  useTranslations as ClientUseTranslations,
} from "../react/index.js";
import { retypeAtBoundary, type ErasedIntl } from "../react/internal.js";
import { collectCompiled, routeWordsFor, type WithRouteWords } from "./route-words.js";
import {
  createCatalogCache,
  createErrorClients,
  createGetTranslations,
  errorBindingOf,
  isLocalizedRoutes,
  localizePathname,
  createGetMessages,
  namespaceIntlOf,
  pinnedView,
  renderLocalizedLink,
  throwUnsupportedLocale,
  toNextIntlConfig,
  type ErasedNextIntlConfig,
  type ErrorBindingLike,
  type ErrorRegistry,
  type IntlFor,
} from "./shared.js";
import type {
  GetTranslationsFn,
  LocalizedLinkProps,
  LocalizedNavigation,
  NextErrorsPart,
  NextI18nSource,
  NextIntlConfig,
  NextIntlInstance,
  NextIntlOptions,
  NextNavigationAdapter,
} from "./types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

export type {
  IntlContextValue,
  IntlProviderProps,
  ReactIntl,
  ReactTranslationFn,
  TProps,
  UseNowOptions,
} from "../react/index.js";

export type {
  ClientMessages,
  GetTranslationsFn,
  NextErrorsPart,
  LocalizedLinkProps,
  LocalizedNavigation,
  LocalizedRouter,
  LocalizedRouterNavigateOptions,
  NextIntlConfig,
  NextIntlInstance,
  NextNavigationAdapter,
  NextRouterLike,
} from "./types.js";

/** State for one React Server Components request, memoized by `React.cache`. */
class RequestScope {
  /** Locale set by `setRequestLocale()` or resolved once by `getLocale()`. */
  locale: string | undefined = undefined;
  /** Whether `React.cache` was confirmed to memoize this scope (i.e. we are inside a request). */
  isVerified = false;
  /** Locale-pinned intl instances per `createNextIntl()` config, for this request only. */
  readonly intlsByConfig = new WeakMap<object, Map<string, ErasedIntl>>();
}

// The long, fix-naming messages are development-only: the NODE_ENV check is inline at each throw
// (not a helper call) so production bundles fold it and keep only the short messages.
const outsideRequestScopeMessage = (): string =>
  typeof process === "object" && typeof Deno !== "object" && process.env.NODE_ENV !== "production"
    ? "[typedintl] setRequestLocale() called outside a React Server Component request scope; wrap the handler with runWithLocale()"
    : "[typedintl] setRequestLocale() called outside a request scope";

const throwClientOnly = (name: string): never => {
  throw new Error(`[typedintl] ${name} is a client API; use it in a "use client" component`);
};

/** A stub for a client-only export that throws a clear error when used in the server graph. */
const clientOnly = (name: string) => (): never => throwClientOnly(name);

// Same export names as the client entry (TypeScript only sees the client `.d.ts`), as stubs that
// throw instead of pulling client-only React code into the react-server bundle.
/** Client API: throws in React Server Components. Render it from a `"use client"` module. */
export const IntlProvider: typeof ClientIntlProvider = clientOnly("IntlProvider");
/** Client API: throws in React Server Components. Use `getTranslations()` instead. */
export const useTranslations: typeof ClientUseTranslations = clientOnly("useTranslations");
/** Client API: throws in React Server Components. Use `getLocale()` instead. */
export const useLocale: typeof ClientUseLocale = clientOnly("useLocale");
/** Client API: throws in React Server Components. */
export const useNow: typeof ClientUseNow = clientOnly("useNow");
/** Client API: throws in React Server Components. */
export const useOnLocaleChange: typeof ClientUseOnLocaleChange = clientOnly("useOnLocaleChange");
/** Client API: throws in React Server Components. Use `getTranslations()` instead. */
// oxlint-disable-next-line id-length -- `T` is the public component name
export const T: typeof ClientT = clientOnly("T");
/** Client API: reading `Provider` / `Consumer` throws in React Server Components. */
export const IntlContext: typeof ClientIntlContext = retypeAtBoundary(
  Object.defineProperties(
    {},
    {
      Provider: { get: clientOnly("IntlContext") },
      Consumer: { get: clientOnly("IntlContext") },
    },
  ),
);

/** `React.cache(() => new RequestScope())`, `null` when React has no `cache`. Built lazily. */
let cachedScopeFactory: (() => unknown) | null | undefined;

/**
 * The current RSC request scope, or `undefined` outside one (route handlers, server actions,
 * plain Node). `React.cache` only memoizes during an RSC render; elsewhere it returns a fresh
 * value per call, so each new scope is probed once with a second call to tell the two apart.
 */
function getRequestScope(): RequestScope | undefined {
  if (cachedScopeFactory === undefined) {
    const reactCache: unknown = "cache" in React ? React.cache : undefined;
    const factory: unknown = isFn(reactCache) ? reactCache(() => new RequestScope()) : undefined;
    cachedScopeFactory = isFn(factory) ? factory : null;
  }
  if (!cachedScopeFactory) return undefined;
  const scope = cachedScopeFactory();
  if (!(scope instanceof RequestScope)) return undefined;
  if (scope.isVerified) return scope;
  if (cachedScopeFactory() !== scope) return undefined;
  scope.isVerified = true;
  return scope;
}

/** Locale of the current request: `setRequestLocale()` first, then `runWithLocale()`. */
const getCurrentRequestLocale = (): string | undefined =>
  getRequestScope()?.locale ?? getRequestLocale();

/** The current request locale when `routes` supports it, else `undefined`. */
const getRequestLocaleFor = <TLocale extends string>(
  routes: LocalizedRouteHelpers<TLocale> | undefined,
): TLocale | undefined => {
  const requestLocale = getCurrentRequestLocale();
  if (requestLocale === undefined) return undefined;
  if (!routes) return retypeAtBoundary<TLocale>(requestLocale);
  return routes.locales.find((locale) => locale === requestLocale);
};

/**
 * Standalone localized link for Server Components (no route table bound).
 *
 * The locale is `props.locale`, else the current request locale (`setRequestLocale()` or
 * `runWithLocale()`), else `props.routes.defaultLocale`. Unsafe schemes (`javascript:`,
 * `data:`, ...) render without an `href`; hash-only and query-only hrefs pass through.
 *
 * @param props - See {@link LocalizedLinkProps}.
 * @returns An `<a>` element.
 * @example
 * ```tsx
 * <Link href="/about" routes={routes}>About</Link>
 * ```
 */
export function Link<TLocale extends string = string>(
  props: LocalizedLinkProps<TLocale>,
): ReactNode {
  const activeLocale = getRequestLocaleFor(props.routes) ?? props.routes?.defaultLocale;
  return renderLocalizedLink(props, undefined, activeLocale);
}

/**
 * Create a `Link` and `getPathname` bound to a localized route table (server entry).
 * `usePathname` / `useRouter` throw: they are client-only.
 *
 * @param routesOrConfig - A `defineLocalizedRoutes()` result or its config.
 * @param adapter - Optional Next.js primitives; `getLocale` overrides the request locale.
 * @returns The bound navigation helpers.
 * @example
 * ```tsx
 * const { Link, getPathname } = createLocalizedNavigation(routes);
 * ```
 */
export function createLocalizedNavigation<
  const TLocale extends string,
  const TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
>(
  routesOrConfig:
    | LocalizedRoutes<TLocale, TPathnames>
    | DefineLocalizedRoutesConfig<TLocale, TPathnames>,
  adapter?: NextNavigationAdapter<TLocale>,
): LocalizedNavigation<TLocale, TPathnames> {
  const routes = isLocalizedRoutes(routesOrConfig)
    ? routesOrConfig
    : defineLocalizedRoutes(routesOrConfig);

  const BoundLink = (props: LocalizedLinkProps<TLocale>): ReactNode =>
    renderLocalizedLink(
      props,
      routes,
      adapter?.getLocale?.() ?? getRequestLocaleFor(routes) ?? routes.defaultLocale,
      adapter,
    );

  return {
    routes,
    Link: BoundLink,
    usePathname: () => throwClientOnly("usePathname"),
    useRouter: () => throwClientOnly("useRouter"),
    getPathname: (options) => localizePathname(routes, options),
  };
}

/** Sets the per-request locale; outside a request scope it only accepts the enclosing `runWithLocale` locale. */
const setScopedRequestLocale = (locale: string): void => {
  const scope = getRequestScope();
  if (scope) {
    scope.locale = locale;
    return;
  }
  // No module-global fallback: it would leak one request's locale into concurrent ones.
  const scopedLocale = getRequestLocale();
  if (scopedLocale === locale) return;
  if (scopedLocale === undefined) throw new Error(outsideRequestScopeMessage());
  const conflict = `[typedintl] setRequestLocale("${locale}") conflicts with the enclosing runWithLocale("${scopedLocale}") scope`;
  throw new Error(
    typeof process === "object" && typeof Deno !== "object" && process.env.NODE_ENV !== "production"
      ? `${conflict}; pass "${locale}" to runWithLocale() instead`
      : conflict,
  );
};

/** The per-request intl cache for `config`, or `shared` outside an RSC request scope. */
const getIntlCacheFor = (
  config: object,
  shared: Map<string, ErasedIntl>,
): Map<string, ErasedIntl> => {
  const scope = getRequestScope();
  if (!scope) return shared;
  let intls = scope.intlsByConfig.get(config);
  if (!intls) {
    intls = new Map();
    scope.intlsByConfig.set(config, intls);
  }
  return intls;
};

interface LocaleResolvers<TLocale extends string> {
  readonly isSupported: (locale: unknown) => locale is TLocale;
  readonly defaultLocale: TLocale;
  readonly getRootParamLocale: (() => string | undefined | Promise<string | undefined>) | undefined;
  readonly resolveLocale: (() => string | undefined | Promise<string | undefined>) | undefined;
}

/** Request locale: request scope, then root params, then `resolveLocale`, then the default. */
const resolveRequestLocale = async <TLocale extends string>({
  isSupported,
  defaultLocale,
  getRootParamLocale,
  resolveLocale,
}: LocaleResolvers<TLocale>): Promise<TLocale> => {
  const scope = getRequestScope();
  const requestLocale = scope?.locale ?? getRequestLocale();
  if (isSupported(requestLocale)) return requestLocale;
  const rootParamLocale = await getRootParamLocale?.();
  const resolved = isSupported(rootParamLocale) ? rootParamLocale : await resolveLocale?.();
  if (isSupported(resolved)) {
    if (scope) scope.locale = resolved;
    return resolved;
  }
  return defaultLocale;
};

/**
 * The request's (or an explicit locale's) instance, cached per request scope and locale. Its
 * catalog comes from `catalogsFor`, which loads each lazy locale once per process.
 */
function createRequestIntlFor(
  config: ErasedNextIntlConfig,
  catalogsFor: (locale: string) => Promise<Readonly<Record<string, object | undefined>>>,
  localeFor: (requested: string | undefined) => Promise<string>,
): IntlFor {
  // Used outside an RSC request scope. Bounded: keys are validated configured locales.
  const sharedIntls = new Map<string, ErasedIntl>();
  return async (requested) => {
    const locale = await localeFor(requested);
    const locales = await catalogsFor(locale);
    const intls = getIntlCacheFor(config, sharedIntls);
    let intl = intls.get(locale);
    if (!intl) {
      intl = retypeAtBoundary<ErasedIntl>(createIntl({ ...config, locales, locale }));
      intls.set(locale, intl);
    }
    return intl;
  };
}

/**
 * The instance resolver of the server entry. Namespace mode keeps one process-wide store (words
 * are immutable), read through a view pinned to the request's (or an explicit) locale.
 */
const createIntlFor = (
  config: ErasedNextIntlConfig,
  catalogsFor: (locale: string) => Promise<Readonly<Record<string, object | undefined>>>,
  localeFor: (requested: string | undefined) => Promise<string>,
  namespaceIntl: ErasedIntl | undefined,
): IntlFor =>
  namespaceIntl === undefined
    ? createRequestIntlFor(config, catalogsFor, localeFor)
    : async (requested) => pinnedView(namespaceIntl, await localeFor(requested));

/**
 * Create the Next.js integration for **React Server Components** (the `react-server`
 * export condition).
 *
 * Why it differs from the client `createNextIntl`: there is no long-lived intl instance on
 * the server. The request locale lives in a per-request `React.cache` scope (or the
 * `runWithLocale()` AsyncLocalStorage scope from `@typedintl/core/server` in route handlers and
 * server actions), `getTranslations()` builds locale-pinned instances, and client hooks throw.
 * Both versions return the same {@link NextIntlInstance} shape. `createNextServerIntl` is an alias.
 *
 * Locale resolution for `getLocale()` / `getTranslations()`: `setRequestLocale()` →
 * `runWithLocale()` → `config.getRootParamLocale()` (Next 15+ `next/root-params`) →
 * `config.resolveLocale()` → `config.defaultLocale`.
 *
 * @param input - A `defineI18n` result, or a config with catalogs, locales, syntax, routing, and
 *   locale resolvers.
 * @param options - With a `defineI18n` result: `prefixMode`, `pathnames` (or `routes`),
 *   `navigation` and the locale resolvers.
 * @returns `getTranslations`, `getLocale`, `setRequestLocale`, `Link`, and navigation helpers.
 * @example
 * ```tsx
 * // app/[locale]/layout.tsx
 * setRequestLocale(params.locale);
 * const t = await getTranslations("home");
 * ```
 */
export function createNextIntl<
  TCatalog,
  TLocale extends string,
  TSyntaxId extends string,
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
  TRegistry extends ErrorRegistry = never,
>(
  i18n: NextI18nSource<TCatalog, TLocale, TSyntaxId, TRegistry>,
  options?: NextIntlOptions<TLocale, TPathnames>,
): NextIntlInstance<TCatalog, TLocale, TSyntaxId, TPathnames> & NextErrorsPart<TRegistry, TLocale>;
export function createNextIntl<
  TLocales extends Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
  TPathnames extends Record<string, PathnameEntry<keyof TLocales & string>> = Record<
    string,
    PathnameEntry<keyof TLocales & string>
  >,
>(
  config: NextIntlConfig<TLocales, TDefaultLocale, TSyntax, TPathnames>,
): NextIntlInstance<
  NonNullable<TLocales[TDefaultLocale]>,
  keyof TLocales & string,
  TSyntax["id"],
  TPathnames
>;
export function createNextIntl(input: unknown, options?: object): unknown {
  return createFromConfig(
    toNextIntlConfig(input, options),
    errorBindingOf(input),
    namespaceIntlOf(input),
  );
}

function createFromConfig<
  TLocales extends Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
  TPathnames extends Record<string, PathnameEntry<keyof TLocales & string>> = Record<
    string,
    PathnameEntry<keyof TLocales & string>
  >,
>(
  config: NextIntlConfig<TLocales, TDefaultLocale, TSyntax, TPathnames>,
  binding: ErrorBindingLike | undefined,
  namespaceIntl: ErasedIntl | undefined,
): NextIntlInstance<
  NonNullable<TLocales[TDefaultLocale]>,
  keyof TLocales & string,
  TSyntax["id"],
  TPathnames
> {
  type TLocale = keyof TLocales & string;
  type TCatalog = NonNullable<TLocales[TDefaultLocale]>;

  const routes =
    config.routes ??
    defineLocalizedRoutes<TLocale, TPathnames>({
      locales: Object.keys(config.locales),
      defaultLocale: config.defaultLocale,
      prefixMode: config.prefixMode ?? "as-needed",
      pathnames: config.pathnames,
    });

  const isSupported = (locale: unknown): locale is TLocale =>
    typeof locale === "string" && Object.hasOwn(config.locales, locale);

  const getLocale = (): Promise<TLocale> =>
    resolveRequestLocale<TLocale>({
      isSupported,
      defaultLocale: config.defaultLocale,
      getRootParamLocale: config.getRootParamLocale,
      resolveLocale: config.resolveLocale,
    });

  const localeFor = (requested: string | undefined): Promise<TLocale> => {
    if (requested !== undefined && requested.length > 0 && !isSupported(requested)) {
      throwUnsupportedLocale(requested, config.locales);
    }
    return isSupported(requested) ? Promise.resolve(requested) : getLocale();
  };
  const catalogsFor = createCatalogCache(config);
  const intlFor = createIntlFor(config, catalogsFor, localeFor, namespaceIntl);
  const getMessages = createGetMessages(config, localeFor, {
    catalogsFor,
    compiledOf: (catalog) => (config.syntax?.id === "icu" ? collectCompiled(catalog, {}) : {}),
  });

  const nav = createLocalizedNavigation(routes, {
    ...config.navigation,
    getLocale:
      config.navigation?.getLocale ??
      (() => {
        const requestLocale = getCurrentRequestLocale();
        return isSupported(requestLocale) ? requestLocale : config.defaultLocale;
      }),
  });

  return {
    ...nav,
    ...createErrorClients(binding, intlFor, () => throwClientOnly("useErrorClient")),
    getTranslations: retypeAtBoundary<GetTranslationsFn<TCatalog, TLocale, TSyntax["id"]>>(
      createGetTranslations(intlFor),
    ),
    getLocale,
    getMessages: retypeAtBoundary<NextIntlInstance<TCatalog, TLocale>["getMessages"]>(getMessages),
    // Validated first: the locale often comes straight from `params`, and an unsupported one must
    // never reach the request scope (the standalone `Link` builds hrefs from it).
    setRequestLocale: (locale) => {
      if (!isSupported(locale)) {
        // JSON-quoted: request input, so control characters stay escaped in logs.
        throw new RangeError(
          `[typedintl] setRequestLocale(): unsupported locale ${JSON.stringify(locale)}`,
        );
      }
      setScopedRequestLocale(locale);
    },
    // Like the module-level export: a Server Component cannot provide client context, and a
    // passthrough would drop `messages` and `locale` without a word.
    IntlProvider: clientOnly("IntlProvider"),
    useTranslations: () => throwClientOnly("useTranslations"),
    useLocale: () => throwClientOnly("useLocale"),
  };
}

/** Alias of the server {@link createNextIntl}, for call sites that want to be explicit. */
export const createNextServerIntl = createNextIntl;

/**
 * Alias of the server {@link createNextIntl}: both entries export both names, so one import works
 * in either graph and resolves to the implementation for the graph it runs in.
 */
export const createNextClientIntl = createNextIntl;

/**
 * A route segment (page, layout) that also sends the words of the namespaces its Client Components
 * import, in the request's locale, with its RSC payload: the browser renders them before hydration
 * and on a client navigation alike, instead of loading them once the route's code ran.
 * `withTypedintl` wraps each segment's default export with it; not written by hand.
 *
 * @internal
 */
export const withRouteWords: WithRouteWords = routeWordsFor(getCurrentRequestLocale);
