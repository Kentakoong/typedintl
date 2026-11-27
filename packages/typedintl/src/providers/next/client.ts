"use client";

import { createElement, useContext, useSyncExternalStore, type ReactNode } from "react";
import { createIntl, type SyntaxAdapter } from "../../core/index.js";
import {
  defineLocalizedRoutes,
  type DefineLocalizedRoutesConfig,
  type LocalizedRoutes,
  type PathnameEntry,
} from "../../seo/index.js";
import { IntlContext, IntlProvider, useLocale, useTranslations } from "../react/index.js";
import {
  reportRejection,
  retypeAtBoundary,
  toReactTranslationFn,
  type ErasedIntl,
  type ErasedReactTranslationFn,
} from "../react/internal.js";
import {
  isExternalHref,
  isLocalizedRoutes,
  renderLocalizedLink,
  resolveLocalizedHref,
} from "./shared.js";
import type {
  GetTranslationsFn,
  LocalizedLinkProps,
  LocalizedNavigation,
  LocalizedRouter,
  LocalizedRouterNavigateOptions,
  NextIntlConfig,
  NextIntlInstance,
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

const defaultPathname = (): string =>
  typeof window === "undefined" ? "/" : window.location.pathname;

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
 * @param routesOrConfig - A `defineLocalizedRoutes()` result or its config.
 * @param adapter - Optional Next.js primitives (`next/link`, `usePathname`, `useRouter`).
 * @returns The bound navigation helpers.
 * @example
 * ```tsx
 * import NextLink from "next/link";
 * import { usePathname, useRouter } from "next/navigation";
 * export const { Link, useRouter: useLocalizedRouter } = createLocalizedNavigation(routes, {
 *   Link: NextLink, usePathname, useRouter,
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
  const useAdapterPathname = adapter?.usePathname ?? defaultPathname;
  const useAdapterRouter = adapter?.useRouter ?? (() => undefined);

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
    getPathname: ({ href, locale, params }) =>
      isExternalHref(href) ? href : routes.withLocale.unsafe(href, locale, params),
  };
}

interface ClientTranslationsDeps {
  readonly intl: ErasedIntl;
  readonly locales: Readonly<Record<string, object | undefined>>;
  readonly hasLoader: boolean;
  readonly createLocaleIntl: (locale: string) => ErasedIntl;
}

type TranslationsArg =
  | string
  | { readonly locale?: string | undefined; readonly namespace?: string | undefined };

/** Client `getTranslations`: the shared client instance, or a per-locale pinned instance. */
const createClientTranslations = ({
  intl,
  locales,
  hasLoader,
  createLocaleIntl,
}: ClientTranslationsDeps): ((arg?: TranslationsArg) => Promise<ErasedReactTranslationFn>) => {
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

  const intlFor = async (requested: string | undefined): Promise<ErasedIntl> => {
    const active = intl.getLocale();
    if (requested === undefined || requested.length === 0 || requested === active) {
      if (hasLoader && !locales[active]) await intl.preloadLocale(active);
      return intl;
    }
    if (!Object.hasOwn(locales, requested)) {
      throw new RangeError(
        `[typedintl] getTranslations(): unsupported locale "${requested}". Expected one of: ${Object.keys(locales).join(", ")}.`,
      );
    }
    const pinned = pinnedFor(requested);
    if (hasLoader && !locales[requested]) await pinned.preloadLocale(requested);
    return pinned;
  };

  return async (arg) => {
    const options = typeof arg === "object" ? arg : undefined;
    const namespace = typeof arg === "string" ? arg : options?.namespace;
    const target = await intlFor(options?.locale);
    return toReactTranslationFn(
      namespace !== undefined && namespace.length > 0 ? target.t.scope(namespace) : target.t,
    );
  };
};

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
 * @param config - Catalogs, locales, syntax, routing, and navigation adapter.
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
> {
  type TLocale = keyof TLocales & string;
  type TCatalog = NonNullable<TLocales[TDefaultLocale]>;

  const createLocaleIntl = (defaultLocale: TLocale): ErasedIntl =>
    retypeAtBoundary<ErasedIntl>(createIntl({ ...config, defaultLocale }));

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

  const getTranslationsImpl = createClientTranslations({
    intl: erasedClientIntl,
    locales: config.locales,
    hasLoader: config.load !== undefined,
    createLocaleIntl,
  });

  return {
    ...nav,
    getTranslations:
      retypeAtBoundary<GetTranslationsFn<TCatalog, TLocale, TSyntax["id"]>>(getTranslationsImpl),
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
