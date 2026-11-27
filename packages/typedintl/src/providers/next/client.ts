"use client";

import { createElement, useContext, useSyncExternalStore, type ReactNode } from "react";
import {
  createIntl,
  type CatalogObject,
  type IntlInstance,
  type SyntaxAdapter,
  type TranslationFn,
} from "../../core/index.js";
import {
  defineLocalizedRoutes,
  type DefineLocalizedRoutesConfig,
  type LocalizedRoutes,
  type PathnameEntry,
} from "../../seo/index.js";
import { IntlContext, IntlProvider, useLocale, useTranslations } from "../react/index.js";
import {
  isExternalHref,
  isLocalizedRoutes,
  prefixFallback,
  renderBoundLink,
  wrapT,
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

const noopSub = () => () => {};

const defaultPathname = (): string =>
  typeof window === "undefined" ? "/" : window.location.pathname;

const useActiveLocale = <TLocale extends string>(
  fallback: () => TLocale,
): { readonly locale: TLocale; readonly setLocale?: (locale: TLocale) => Promise<void> } => {
  const ctx = useContext(IntlContext);
  const locale = useSyncExternalStore(
    ctx ? (cb) => ctx.i.subscribe(cb) : noopSub,
    ctx ? () => ctx.i.getLocale() : fallback,
    ctx ? () => ctx.i.getLocale() : fallback,
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Context stores string locale, narrowed to TLocale
  const typedLocale = locale as TLocale;
  return ctx
    ? { locale: typedLocale, setLocale: (l: TLocale) => ctx.i.setLocale(l) }
    : { locale: typedLocale };
};

export function Link<TLocale extends string = string>(
  props: LocalizedLinkProps<TLocale>,
): ReactNode {
  const {
    href,
    locale,
    params,
    routes,
    prefetch: _p,
    replace: _r,
    scroll: _s,
    shallow: _sh,
    ...rest
  } = props;
  const ctx = useContext(IntlContext);
  const current = useSyncExternalStore(
    ctx ? (cb) => ctx.i.subscribe(cb) : noopSub,
    ctx ? () => ctx.i.getLocale() : () => routes?.defaultLocale ?? "",
    ctx ? () => ctx.i.getLocale() : () => routes?.defaultLocale ?? "",
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Narrow store locale string to TLocale
  const targetLocale = (locale ?? (current.length > 0 ? current : undefined)) as
    | TLocale
    | undefined;
  const resolvedHref = isExternalHref(href)
    ? href
    : routes && targetLocale !== undefined && targetLocale.length > 0
      ? routes.withLocale(href, targetLocale, params)
      : prefixFallback(href, targetLocale);
  return createElement("a", { ...rest, href: resolvedHref });
}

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
    return renderBoundLink(props, routes, activeLocale, adapter);
  };

  const useNavPathname = (): string => routes.withoutLocale(useAdapterPathname());

  const useNavRouter = (): LocalizedRouter<TLocale> => {
    const { locale: activeLocale, setLocale } = useActiveLocale(getFallbackLocale);
    const baseRouter = useAdapterRouter();

    const buildTarget = (
      href: string,
      options?: LocalizedRouterNavigateOptions<TLocale>,
    ): { readonly target: string; readonly rest: Record<string, unknown> } => {
      const targetLocale = options?.locale ?? activeLocale;
      const target = isExternalHref(href)
        ? href
        : routes.withLocale(href, targetLocale, options?.params);
      const { locale: _l, params: _p, ...rest } = options ?? {};
      if (
        options?.locale !== undefined &&
        options.locale.length > 0 &&
        options.locale !== activeLocale
      ) {
        void setLocale?.(options.locale);
        adapter?.onLocaleChange?.(options.locale);
      }
      return { target, rest };
    };

    return {
      push(href, options) {
        const { target, rest } = buildTarget(href, options);
        if (baseRouter) baseRouter.push(target, rest);
        else if (typeof window !== "undefined") window.history.pushState(null, "", target);
      },
      replace(href, options) {
        const { target, rest } = buildTarget(href, options);
        if (baseRouter) baseRouter.replace(target, rest);
        else if (typeof window !== "undefined") window.history.replaceState(null, "", target);
      },
      prefetch(href, options) {
        const { target, rest } = buildTarget(href, options);
        baseRouter?.prefetch?.(target, rest);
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
    };
  };

  return {
    routes,
    Link: BoundLink,
    usePathname: useNavPathname,
    useRouter: useNavRouter,
    getPathname: ({ href, locale, params }) =>
      isExternalHref(href) ? href : routes.withLocale(href, locale, params),
  };
}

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

  const clientIntl = createIntl({
    defaultLocale: config.defaultLocale,
    fallbackLocale: config.fallbackLocale,
    locales: config.locales,
    syntax: config.syntax,
    load: config.load,
    onMissing: config.onMissing,
  });

  const scopedIntls = new Map<TLocale, IntlInstance<CatalogObject, TLocale, string>>();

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
    getLocale: () => clientIntl.getLocale(),
    onLocaleChange: (l) => {
      void clientIntl.setLocale(l);
      config.navigation?.onLocaleChange?.(l);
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

  const getTranslationsImpl = async (
    arg?:
      | string
      | { readonly locale?: TLocale | undefined; readonly namespace?: string | undefined },
  ): Promise<TranslationFn<CatalogObject, string>> => {
    const opts = typeof arg === "object" && arg !== null ? arg : undefined;
    const ns = typeof arg === "string" ? arg : opts?.namespace;
    const targetLocale = opts?.locale;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Normalize catalog/syntax generics for internal cache lookup
    let targetIntl = clientIntl as unknown as IntlInstance<CatalogObject, TLocale, string>;
    if (
      targetLocale !== undefined &&
      targetLocale.length > 0 &&
      targetLocale !== clientIntl.getLocale()
    ) {
      let cached = scopedIntls.get(targetLocale);
      if (!cached) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Create locale-pinned IntlInstance normalized for internal Map
        cached = createIntl({
          defaultLocale: targetLocale,
          fallbackLocale: config.fallbackLocale,
          locales: config.locales,
          syntax: config.syntax,
          load: config.load,
          onMissing: config.onMissing,
        }) as unknown as IntlInstance<CatalogObject, TLocale, string>;
        scopedIntls.set(targetLocale, cached);
      }
      if (config.load && !config.locales[targetLocale]) {
        await cached.preloadLocale(targetLocale);
      }
      targetIntl = cached;
    } else if (config.load && !config.locales[clientIntl.getLocale()]) {
      await clientIntl.preloadLocale(clientIntl.getLocale());
    }
    return wrapT(
      ns !== undefined && ns.length > 0
        ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Normalize scoped TranslationFn signature
          (targetIntl.t.scope(ns) as TranslationFn<CatalogObject, string>)
        : targetIntl.t,
    );
  };

  return {
    ...nav,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Conditional overload signature for GetTranslationsFn
    getTranslations: getTranslationsImpl as unknown as GetTranslationsFn<
      TCatalog,
      TLocale,
      TSyntax["id"]
    >,
    getLocale: () => Promise.resolve(clientIntl.getLocale()),
    setRequestLocale: (locale) => {
      void clientIntl.setLocale(locale);
    },
    IntlProvider: BoundProvider,
    useTranslations,
    useLocale,
  };
}
