import { isFn } from "@typedintl/shared";
import * as React from "react";
import { createElement, Fragment, type ReactNode } from "react";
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
  NextIntlConfig,
  NextIntlInstance,
  NextNavigationAdapter,
} from "./types.js";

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

interface RequestBox<TLocale extends string> {
  locale?: TLocale | undefined;
  readonly intls: Map<TLocale, IntlInstance<CatalogObject, TLocale, string>>;
}

const serverHookError = (name: string): never => {
  throw new Error(`${name}() is client-only and cannot be called in a React Server Component.`);
};

function getReactCache(): (<T extends (...args: never[]) => unknown>(fn: T) => T) | undefined {
  if (!("cache" in React)) return undefined;
  const candidate: unknown = React.cache;
  if (!isFn(candidate)) return undefined;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Narrow React.cache runtime feature detection to cache HOC type
  return candidate as <T extends (...args: never[]) => unknown>(fn: T) => T;
}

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
  const resolvedHref = isExternalHref(href)
    ? href
    : routes
      ? routes.withLocale(href, locale ?? routes.defaultLocale, params)
      : prefixFallback(href, locale);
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

  const BoundLink = (props: LocalizedLinkProps<TLocale>): ReactNode =>
    renderBoundLink(props, routes, adapter?.getLocale?.() ?? routes.defaultLocale, adapter);

  return {
    routes,
    Link: BoundLink,
    usePathname: () => serverHookError("usePathname"),
    useRouter: () => serverHookError("useRouter"),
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

  const routes =
    config.routes ??
    defineLocalizedRoutes<TLocale, TPathnames>({
      locales: Object.keys(config.locales),
      defaultLocale: config.defaultLocale,
      prefixMode: config.prefixMode ?? "as-needed",
      pathnames: config.pathnames,
    });

  const reactCache = getReactCache();
  const getCacheBox = reactCache
    ? reactCache((): RequestBox<TLocale> => ({ intls: new Map() }))
    : undefined;
  const fallbackBox: RequestBox<TLocale> = { intls: new Map() };

  const getBox = (): RequestBox<TLocale> => {
    if (getCacheBox) {
      const a = getCacheBox();
      const b = getCacheBox();
      if (a === b) return a;
    }
    return fallbackBox;
  };

  const isSupported = (l: unknown): l is TLocale =>
    typeof l === "string" && Object.hasOwn(config.locales, l);

  const setRequestLocale = (locale: TLocale): void => {
    getBox().locale = locale;
  };

  const getLocale = async (): Promise<TLocale> => {
    const box = getBox();
    if (box.locale !== undefined && isSupported(box.locale)) {
      return box.locale;
    }
    const resolved = await config.resolveLocale?.();
    if (isSupported(resolved)) {
      box.locale = resolved;
      return resolved;
    }
    return config.defaultLocale;
  };

  const getTranslationsImpl = async (
    arg?:
      | string
      | { readonly locale?: TLocale | undefined; readonly namespace?: string | undefined },
  ): Promise<TranslationFn<CatalogObject, string>> => {
    const opts = typeof arg === "object" && arg !== null ? arg : undefined;
    const ns = typeof arg === "string" ? arg : opts?.namespace;
    const locale =
      opts?.locale !== undefined && isSupported(opts.locale) ? opts.locale : await getLocale();

    const box = getBox();
    let intl = box.intls.get(locale);
    if (!intl) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Create per-request IntlInstance stored in typed cache map
      intl = createIntl({
        defaultLocale: locale,
        fallbackLocale: config.fallbackLocale,
        locales: config.locales,
        syntax: config.syntax,
        load: config.load,
        onMissing: config.onMissing,
      }) as unknown as IntlInstance<CatalogObject, TLocale, string>;
      box.intls.set(locale, intl);
    }

    if (config.load && !config.locales[locale]) {
      await intl.preloadLocale(locale);
    }

    return wrapT(
      ns !== undefined && ns.length > 0
        ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Normalize scoped TranslationFn signature
          (intl.t.scope(ns) as TranslationFn<CatalogObject, string>)
        : intl.t,
    );
  };

  const nav = createLocalizedNavigation(routes, {
    ...config.navigation,
    getLocale: () => getBox().locale ?? config.defaultLocale,
  });

  return {
    ...nav,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Conditional overload signature for GetTranslationsFn
    getTranslations: getTranslationsImpl as unknown as GetTranslationsFn<
      TCatalog,
      TLocale,
      TSyntax["id"]
    >,
    getLocale,
    setRequestLocale,
    IntlProvider: ({ children }) => createElement(Fragment, null, children),
    useTranslations: () => serverHookError("useTranslations"),
    useLocale: () => serverHookError("useLocale"),
  };
}
