"use client";

import { usePathname as useNextPathname, useRouter as useNextRouter } from "next/navigation.js";
import { createElement, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { createIntl, type SyntaxAdapter } from "../../core/index.js";
import {
  defineLocalizedRoutes,
  type DefineLocalizedRoutesConfig,
  type LocalizedRoutes,
  type PathnameEntry,
} from "../../seo/index.js";
import { IntlContext, IntlProvider, useLocale, useTranslations } from "../react/index.js";
import { reportRejection, retypeAtBoundary, type ErasedIntl } from "../react/internal.js";
import {
  createErrorClients,
  createGetTranslations,
  errorBindingOf,
  isLocalizedRoutes,
  localizePathname,
  renderLocalizedLink,
  resolveLocalizedHref,
  toNextIntlConfig,
  type ErrorBindingLike,
  type ErrorRegistry,
  type IntlFor,
} from "./shared.js";
import type {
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
): { readonly locale: TLocale; readonly setLocale?: (locale: TLocale) => Promise<void> } => {
  const context = useContext(IntlContext);
  const intl = context?.intl;
  const getLocale = intl?.getLocale ?? fallback;
  const locale = useSyncExternalStore(intl?.subscribe ?? noopSubscribe, getLocale, getLocale);
  const typedLocale = retypeAtBoundary<TLocale>(locale);
  return context
    ? { locale: typedLocale, setLocale: (next: TLocale) => context.intl.setLocale(next) }
    : { locale: typedLocale };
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

  const useNavRouter = (): LocalizedRouter<TLocale> => {
    const { locale: activeLocale, setLocale } = useActiveLocale(getFallbackLocale);
    const baseRouter = useAdapterRouter();

    /** Localize `href`; `undefined` target means an unsafe scheme that must not navigate. */
    const buildTarget = (
      href: string,
      options?: LocalizedRouterNavigateOptions<TLocale>,
    ): { readonly target: string | undefined; readonly rest: Record<string, unknown> } => {
      const targetLocale = options?.locale ?? activeLocale;
      const target = resolveLocalizedHref(href, (pathname) =>
        routes.withLocale.unsafe(pathname, targetLocale, options?.params),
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
    if (!Object.hasOwn(locales, requested)) {
      const message = `[typedintl] getTranslations(): unsupported locale "${requested}"`;
      // Inline dev check so production bundles keep only the short message.
      throw new RangeError(
        typeof process !== "undefined" && process.env.NODE_ENV !== "production"
          ? `${message}. Expected one of: ${Object.keys(locales).join(", ")}.`
          : message,
      );
    }
    const pinned = pinnedFor(requested);
    if (hasLoader && !locales[requested]) await pinned.preloadLocale(requested);
    return pinned;
  };
};

/** Error client of the nearest provider's instance (else `fallback`), recreated per locale. */
function useNextErrorClient(binding: ErrorBindingLike, fallback: ErasedIntl): unknown {
  const intl = useContext(IntlContext)?.intl ?? fallback;
  const locale = useSyncExternalStore(intl.subscribe, intl.getLocale, intl.getLocale);
  // `locale` is a deliberate dependency: a new client per locale makes memoized renders recompute.
  // oxlint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies -- see above
  return useMemo(() => binding.create(intl), [binding, intl, locale]);
}

/**
 * Create the Next.js integration for the **client** bundle (the default export condition).
 *
 * Why there are two `createNextIntl`s: `typedintl/providers/next` resolves to `server.ts`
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
  return createFromConfig(toNextIntlConfig(input, options), errorBindingOf(input));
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
): NextIntlInstance<
  NonNullable<TLocales[TDefaultLocale]>,
  keyof TLocales & string,
  TSyntax["id"],
  TPathnames
> {
  type TLocale = keyof TLocales & string;
  type TCatalog = NonNullable<TLocales[TDefaultLocale]>;

  // `locale`, not `defaultLocale`: the pinned instance must still fall back to the default locale.
  const createLocaleIntl = (locale: TLocale): ErasedIntl =>
    retypeAtBoundary<ErasedIntl>(createIntl({ ...config, locale }));

  const clientIntl = createIntl(config);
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
    getLocale: clientIntl.getLocale,
    onLocaleChange: (locale) => {
      // Fire-and-forget from a sync navigation call; failures are reported, never unhandled.
      reportRejection(clientIntl.setLocale(locale));
      config.navigation?.onLocaleChange?.(locale);
    },
  });

  const BoundProvider: NextIntlInstance<
    TCatalog,
    TLocale,
    TSyntax["id"],
    TPathnames
  >["IntlProvider"] = (props) =>
    createElement(
      IntlProvider<TCatalog, TLocale, TSyntax["id"]>,
      {
        intl: props.intl ?? clientIntl,
        locale: props.locale,
        now: props.now,
      },
      props.children,
    );

  const intlFor = createClientIntlFor({
    intl: erasedClientIntl,
    locales: config.locales,
    hasLoader: config.load !== undefined,
    createLocaleIntl,
  });

  return {
    ...nav,
    ...createErrorClients(binding, intlFor, (bound) => useNextErrorClient(bound, erasedClientIntl)),
    getTranslations: retypeAtBoundary<GetTranslationsFn<TCatalog, TLocale, TSyntax["id"]>>(
      createGetTranslations(intlFor),
    ),
    getLocale: () => Promise.resolve(clientIntl.getLocale()),
    setRequestLocale: (locale) => {
      // Sync API by contract; the catalog load is observed so it can never reject unhandled.
      reportRejection(clientIntl.setLocale(locale));
    },
    IntlProvider: BoundProvider,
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
