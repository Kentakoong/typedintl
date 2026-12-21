"use client";

import { usePathname as useNextPathname, useRouter as useNextRouter } from "next/navigation.js";
import { createElement, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import {
  createIntl,
  type IntlInstance,
  type Namespace,
  type SyntaxAdapter,
} from "../../core/index.js";
import {
  defineLocalizedRoutes,
  type DefineLocalizedRoutesConfig,
  type LocalizedRoutes,
  type PathnameEntry,
} from "../../seo/index.js";
import { useErrorNamespacesOf, useReadyErrorClient } from "../react/error-client-hook.js";
import { IntlContext, IntlProvider, useLocale, useTranslations } from "../react/index.js";
import {
  reportRejection,
  retypeAtBoundary,
  type ErasedIntl,
  type UseErrorClientOptions,
} from "../react/internal.js";
import {
  createErrorClients,
  createGetTranslations,
  errorBindingOf,
  isLazyLocale,
  isLocalizedRoutes,
  localizeHref,
  localizePathname,
  namespaceIntlOf,
  pinnedView,
  renderLocalizedLink,
  resolveLocalizedHref,
  seedCompiled,
  throwUnsupportedLocale,
  toNextIntlConfig,
  type ErasedNextIntlConfig,
  type ErrorBindingLike,
  type ErrorRegistry,
  type IntlFor,
} from "./shared.js";
import type {
  ClientMessages,
  GetTranslationsFn,
  LocalizedLinkProps,
  LocalizedNavigation,
  LocalizedRouter,
  LocalizedRouterNavigateOptions,
  NextErrorsPart,
  NextI18nSource,
  NextIntlConfig,
  NextIntlInstance,
  NextIntlOptions,
  NextNavigationAdapter,
  NextRouterLike,
} from "./types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

export {
  IntlContext,
  IntlProvider,
  T,
  useLocale,
  useNow,
  useOnLocaleChange,
  useTranslations,
  type IntlContextValue,
  type IntlProviderProps,
  type ReactIntl,
  type ReactTranslationFn,
  type TProps,
  type UseNowOptions,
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

const noopSubscribe = (): (() => void) => () => {};

/** `usePathname` from `next/navigation`; `window.location` outside a Next.js router. */
const useDefaultPathname = (): string =>
  useNextPathname() ?? (typeof window === "undefined" ? "/" : window.location.pathname);

/** `useRouter` from `next/navigation`; `undefined` outside a Next.js router (where it throws). */
const useDefaultRouter = (): NextRouterLike | undefined => {
  try {
    // Called unconditionally on every render; the try only catches its "app router not mounted"
    // invariant, so hook order is unaffected.
    // oxlint-disable-next-line react/hooks, react-hooks/rules-of-hooks -- see above
    return useNextRouter();
  } catch {
    return undefined;
  }
};

/** Locale of the nearest `<IntlProvider>`, or `fallback()` when there is none. */
const useActiveLocale = <TLocale extends string>(
  fallback: () => TLocale,
): {
  readonly locale: TLocale;
  /** The provider's instance: what `setLocale` switches (stable while the provider keeps it). */
  readonly intl?: { setLocale(locale: string): Promise<void> } | undefined;
} => {
  const context = useContext(IntlContext);
  const intl = context?.intl;
  const getLocale = intl?.getLocale ?? fallback;
  const locale = useSyncExternalStore(intl?.subscribe ?? noopSubscribe, getLocale, getLocale);
  return { locale: retypeAtBoundary<TLocale>(locale), intl };
};

/**
 * Standalone localized link (no route table bound). Uses `props.routes` when given,
 * otherwise prefixes root-relative hrefs with `/{locale}`.
 *
 * The locale is `props.locale`, else the nearest `<IntlProvider>`'s locale, else
 * `props.routes.defaultLocale`. Unsafe schemes (`javascript:`, `data:`, ...) render without
 * an `href`; hash-only and query-only hrefs pass through unchanged.
 *
 * @param props - See {@link LocalizedLinkProps}.
 * @returns An `<a>` element.
 * @example
 * ```tsx
 * <Link href="/pricing" locale="fr">Tarifs</Link> // <a href="/fr/pricing">
 * ```
 */
export function Link<TLocale extends string = string>(
  props: LocalizedLinkProps<TLocale>,
): ReactNode {
  const { locale: activeLocale } = useActiveLocale(() =>
    retypeAtBoundary<TLocale>(props.routes?.defaultLocale ?? ""),
  );
  return renderLocalizedLink(props, undefined, activeLocale);
}

type BuildTarget<TLocale extends string> = (
  href: string,
  options?: LocalizedRouterNavigateOptions<TLocale>,
) => { readonly target: string | undefined; readonly rest: Record<string, unknown> };

/** Localized router methods that delegate to the Next router, or to `window.history` without one. */
const createRouterMethods = <TLocale extends string>(
  baseRouter: NextRouterLike | undefined,
  buildTarget: BuildTarget<TLocale>,
): LocalizedRouter<TLocale> => ({
  push(href, options) {
    const { target, rest } = buildTarget(href, options);
    if (target === undefined) return;
    if (baseRouter) baseRouter.push(target, rest);
    else if (typeof window !== "undefined") window.history.pushState(null, "", target);
  },
  replace(href, options) {
    const { target, rest } = buildTarget(href, options);
    if (target === undefined) return;
    if (baseRouter) baseRouter.replace(target, rest);
    else if (typeof window !== "undefined") window.history.replaceState(null, "", target);
  },
  prefetch(href, options) {
    const { target, rest } = buildTarget(href, options);
    if (target !== undefined) baseRouter?.prefetch?.(target, rest);
  },
  back() {
    if (baseRouter?.back) baseRouter.back();
    else if (typeof window !== "undefined") window.history.back();
  },
  forward() {
    if (baseRouter?.forward) baseRouter.forward();
    else if (typeof window !== "undefined") window.history.forward();
  },
  refresh() {
    baseRouter?.refresh?.();
  },
});

/**
 * Create a `Link`, `usePathname`, `useRouter`, and `getPathname` bound to a localized route
 * table (client entry). Locale comes from the nearest `<IntlProvider>`, else
 * `adapter.getLocale()`, else the routes' default locale.
 *
 * `usePathname` / `useRouter` default to the ones from `next/navigation` (falling back to
 * `window.location` / `window.history` outside a Next.js router), so a shared config module needs
 * no client-only imports. Pass them in `adapter` only to override.
 *
 * @param routesOrConfig - A `defineLocalizedRoutes()` result or its config.
 * @param adapter - Optional Next.js primitives (`next/link`, or `usePathname` / `useRouter` overrides).
 * @returns The bound navigation helpers.
 * @example
 * ```tsx
 * import NextLink from "next/link";
 * export const { Link, useRouter: useLocalizedRouter } = createLocalizedNavigation(routes, {
 *   Link: NextLink,
 * });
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

  const getFallbackLocale = (): TLocale => adapter?.getLocale?.() ?? routes.defaultLocale;
  const useAdapterPathname = adapter?.usePathname ?? useDefaultPathname;
  const useAdapterRouter = adapter?.useRouter ?? useDefaultRouter;

  const BoundLink = (props: LocalizedLinkProps<TLocale>): ReactNode => {
    const { locale: activeLocale } = useActiveLocale(getFallbackLocale);
    return renderLocalizedLink(props, routes, activeLocale, adapter);
  };

  const useNavPathname = (): string => routes.withoutLocale(useAdapterPathname());

  /** The router for the active locale; the same object while its inputs stay the same. */
  const createNavRouter = (
    baseRouter: NextRouterLike | undefined,
    activeLocale: TLocale,
    intl: { setLocale(locale: string): Promise<void> } | undefined,
  ): LocalizedRouter<TLocale> => {
    const setLocale = intl ? (next: TLocale) => intl.setLocale(next) : undefined;

    /** Localize `href`; `undefined` target means an unsafe scheme that must not navigate. */
    const buildTarget = (
      href: string,
      options?: LocalizedRouterNavigateOptions<TLocale>,
    ): { readonly target: string | undefined; readonly rest: Record<string, unknown> } => {
      const targetLocale = options?.locale ?? activeLocale;
      const target = resolveLocalizedHref(href, (pathname) =>
        localizeHref(routes, pathname, targetLocale, {
          params: options?.params,
          switching: targetLocale !== activeLocale,
        }),
      );
      const { locale: _locale, params: _params, ...rest } = options ?? {};
      if (
        target !== undefined &&
        options?.locale !== undefined &&
        options.locale.length > 0 &&
        options.locale !== activeLocale
      ) {
        // Navigation is synchronous; the catalog load runs in the background and the
        // provider re-renders when it lands. Failures are reported, never unhandled.
        if (setLocale) reportRejection(setLocale(options.locale));
        adapter?.onLocaleChange?.(options.locale);
      }
      return { target, rest };
    };

    return createRouterMethods<TLocale>(baseRouter, buildTarget);
  };

  const useNavRouter = (): LocalizedRouter<TLocale> => {
    const { locale: activeLocale, intl } = useActiveLocale(getFallbackLocale);
    const baseRouter = useAdapterRouter();
    return useMemo(
      () => createNavRouter(baseRouter, activeLocale, intl),
      [baseRouter, activeLocale, intl],
    );
  };

  return {
    routes,
    Link: BoundLink,
    usePathname: useNavPathname,
    useRouter: useNavRouter,
    getPathname: (options) => localizePathname(routes, options),
  };
}

interface ClientIntlsDeps {
  readonly intl: ErasedIntl;
  readonly locales: Readonly<Record<string, object | undefined>>;
  readonly hasLoader: boolean;
  readonly createLocaleIntl: (locale: string) => ErasedIntl;
}

/**
 * The instance for a requested locale, its catalog loaded: the shared client instance for its
 * own locale, else a per-locale pinned instance.
 */
const createClientIntlFor = ({
  intl,
  locales,
  hasLoader,
  createLocaleIntl,
}: ClientIntlsDeps): IntlFor => {
  // Bounded: only configured locales are ever inserted (see the `Object.hasOwn` guard below).
  const pinnedIntls = new Map<string, ErasedIntl>();

  const pinnedFor = (locale: string): ErasedIntl => {
    let pinned = pinnedIntls.get(locale);
    if (!pinned) {
      pinned = createLocaleIntl(locale);
      pinnedIntls.set(locale, pinned);
    }
    return pinned;
  };

  return async (requested) => {
    const active = intl.getLocale();
    if (requested === undefined || requested.length === 0 || requested === active) {
      if (hasLoader && !locales[active]) await intl.preloadLocale(active);
      return intl;
    }
    if (!Object.hasOwn(locales, requested)) throwUnsupportedLocale(requested, locales);
    const pinned = pinnedFor(requested);
    if (hasLoader && !locales[requested]) await pinned.preloadLocale(requested);
    return pinned;
  };
};

/** The namespace values among a binding's error namespaces (names need no loading here). */
function errorNamespaceValues(binding: ErrorBindingLike): readonly Namespace[] {
  const named = binding.namespace;
  return (Array.isArray(named) ? named : [named]).filter(
    (entry): entry is Namespace => entry !== undefined && typeof entry !== "string",
  );
}

/** Error client of the nearest provider's instance (else `fallback`), recreated per locale. */
function useNextErrorClient(
  binding: ErrorBindingLike,
  fallback: ErasedIntl,
  options: UseErrorClientOptions | undefined,
): unknown {
  const context = useContext(IntlContext);
  const intl = context?.intl ?? fallback;
  const locale = useSyncExternalStore(intl.subscribe, intl.getLocale, intl.getLocale);
  // The messages of an error namespace value load with the hook, as `useTranslations` loads one.
  const values = errorNamespaceValues(binding);
  useErrorNamespacesOf(intl, context?.namespaceSet, values, options?.suspense === true);
  // `locale` is a deliberate dependency: a new client per locale makes memoized renders recompute.
  return useReadyErrorClient(
    binding,
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies -- see above
    useMemo(() => binding.create(intl), [binding, intl, locale]),
    options?.suspense === true,
  );
}

/**
 * Create the Next.js integration for the **client** bundle (the default export condition).
 *
 * Why there are two `createNextIntl`s: `@typedintl/core/providers/next` resolves to `server.ts`
 * under the `react-server` condition and to this file otherwise. Both return the same
 * {@link NextIntlInstance} shape so one shared `i18n.ts` works in both graphs, but the
 * implementations differ: this one owns a single client intl instance driven by
 * `<IntlProvider>` and real hooks, while the server one keeps per-request state (React.cache /
 * `runWithLocale`) and throws from client-only hooks. `createNextClientIntl` is an alias.
 *
 * On the client, `setRequestLocale` switches the client instance's locale and
 * `getRootParamLocale` / `resolveLocale` are ignored.
 *
 * @param input - A `defineI18n` result, or a config with catalogs, locales, syntax, routing, and
 *   navigation adapter.
 * @param options - With a `defineI18n` result: `prefixMode`, `pathnames` (or `routes`) and
 *   `navigation`.
 * @returns Bound provider, hooks, `getTranslations`, and localized navigation.
 * @example
 * ```ts
 * // i18n.ts
 * export const { IntlProvider, useTranslations, getTranslations, Link } = createNextIntl({
 *   defaultLocale: "en",
 *   locales: { en, fr },
 * });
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

/**
 * The client `<IntlProvider>`. With `messages` of a lazily loaded locale it renders through an
 * instance of its own seeded with them: requests rendered concurrently on the server never share it,
 * and the shared client instance stays untouched.
 */
function createBoundProvider<TCatalog, TLocale extends string, TSyntaxId extends string>(
  config: ErasedNextIntlConfig,
  clientIntl: IntlInstance<TCatalog, TLocale, TSyntaxId>,
): NextIntlInstance<TCatalog, TLocale, TSyntaxId>["IntlProvider"] {
  const seededIntl = (messages: ClientMessages<TLocale>): typeof clientIntl | undefined => {
    const { locale, catalog, icu } = messages;
    if (!isLazyLocale(config, locale)) return undefined;
    seedCompiled(icu);
    return retypeAtBoundary<typeof clientIntl>(
      createIntl({ ...config, locale, locales: { ...config.locales, [locale]: catalog } }),
    );
  };
  // Bounded: configured locales only.
  const warnedLocales = new Set<string>();

  return (props) => {
    const { messages } = props;
    const seeded = useMemo(() => (messages ? seededIntl(messages) : undefined), [messages]);
    const locale = props.locale ?? messages?.locale;
    if (
      typeof process === "object" &&
      typeof Deno !== "object" &&
      process.env.NODE_ENV !== "production" &&
      typeof window === "undefined" &&
      !props.intl &&
      !seeded &&
      locale !== undefined &&
      isLazyLocale(config, locale) &&
      !warnedLocales.has(locale)
    ) {
      warnedLocales.add(locale);
      console.warn(
        `[typedintl] <IntlProvider locale="${locale}"> rendered on the server without its lazy catalog; pass messages={await getMessages()}`,
      );
    }
    return createElement(
      IntlProvider<TCatalog, TLocale, TSyntaxId>,
      { intl: props.intl ?? seeded ?? clientIntl, locale, now: props.now },
      props.children,
    );
  };
}

/** The client `setRequestLocale`: switches the client instance, in the browser only. */
const createSetRequestLocale =
  <TLocale extends string>(intl: { setLocale(locale: TLocale): Promise<void> }) =>
  (locale: TLocale): void => {
    // Server rendering shares this module between requests: switching the one client instance
    // there would leak the locale into concurrent requests. Use <IntlProvider locale> instead.
    if (typeof window === "undefined") {
      if (
        typeof process === "object" &&
        typeof Deno !== "object" &&
        process.env.NODE_ENV !== "production"
      ) {
        console.warn(
          "[typedintl] setRequestLocale() in a client module is a no-op on the server; use <IntlProvider locale>",
        );
      }
      return;
    }
    // Sync API by contract; the catalog load is observed so it can never reject unhandled.
    reportRejection(intl.setLocale(locale));
  };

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

  // `locale`, not `defaultLocale`: the pinned instance must still fall back to the default locale.
  // Namespace mode keeps the `defineI18n` instance: a locale is a view of its store.
  const createLocaleIntl = (locale: TLocale): ErasedIntl =>
    namespaceIntl === undefined
      ? retypeAtBoundary<ErasedIntl>(createIntl({ ...config, locale }))
      : pinnedView(namespaceIntl, locale);

  const clientIntl =
    namespaceIntl === undefined
      ? createIntl(config)
      : retypeAtBoundary<ReturnType<typeof createIntl<TLocales, TDefaultLocale, TSyntax>>>(
          namespaceIntl,
        );
  const erasedClientIntl = retypeAtBoundary<ErasedIntl>(clientIntl);

  const routes =
    config.routes ??
    defineLocalizedRoutes<TLocale, TPathnames>({
      locales: Object.keys(config.locales),
      defaultLocale: config.defaultLocale,
      prefixMode: config.prefixMode ?? "as-needed",
      pathnames: config.pathnames,
    });

  const nav = createLocalizedNavigation(routes, {
    ...config.navigation,
    getLocale: config.navigation?.getLocale ?? clientIntl.getLocale,
    onLocaleChange: (locale) => {
      // Fire-and-forget from a sync navigation call; failures are reported, never unhandled.
      reportRejection(clientIntl.setLocale(locale));
      config.navigation?.onLocaleChange?.(locale);
    },
  });

  const intlFor = createClientIntlFor({
    intl: erasedClientIntl,
    locales: config.locales,
    hasLoader: config.load !== undefined,
    createLocaleIntl,
  });

  return {
    ...nav,
    ...createErrorClients(binding, intlFor, (bound, options) =>
      useNextErrorClient(bound, erasedClientIntl, options),
    ),
    getTranslations: retypeAtBoundary<GetTranslationsFn<TCatalog, TLocale, TSyntax["id"]>>(
      createGetTranslations(intlFor),
    ),
    getLocale: () => Promise.resolve(clientIntl.getLocale()),
    // Hands messages from the server to the client: no use in a client module.
    getMessages: () =>
      Promise.reject(
        new Error("[typedintl] getMessages is a server API; call it in a Server Component"),
      ),
    setRequestLocale: createSetRequestLocale(clientIntl),
    IntlProvider: createBoundProvider(config, clientIntl),
    useTranslations,
    useLocale,
  };
}

/** Alias of the client {@link createNextIntl}, for call sites that want to be explicit. */
export const createNextClientIntl = createNextIntl;

/**
 * Alias of the client {@link createNextIntl}: both entries export both names, so one import works
 * in either graph and resolves to the implementation for the graph it runs in (the server
 * implementation under the `react-server` condition).
 */
export const createNextServerIntl = createNextIntl;

/**
 * The server entry's `withRouteWords`, which `withTypedintl` wraps App Router segments (Server
 * Components) with to send their Client Components' words: outside the `react-server` graph a
 * segment renders as it is.
 *
 * @param Route - The segment's component.
 * @returns `Route`.
 * @internal
 */
export function withRouteWords<TProps extends object>(
  Route: (props: TProps) => ReactNode | Promise<ReactNode>,
): (props: TProps) => ReactNode | Promise<ReactNode> {
  return Route;
}
