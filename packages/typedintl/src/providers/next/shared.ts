import { isFn, isObj, mergeObj, own } from "@typedintl/shared";
import { createElement, type ReactNode } from "react";
import type { ErrorBindingLike } from "../../core/define-types.js";
import type { SyntaxAdapter } from "../../core/index.js";
import type { ErrorRegistry } from "../../errors/registry/types.js";
import type {
  DefineLocalizedRoutesConfig,
  LocalizedRouteHelpers,
  LocalizedRoutes,
  PathnameEntry,
} from "../../seo/index.js";
import { ICU_COMPILED_VERSION } from "../../syntax/icu/packed.js";
import { registerCompiled } from "../../syntax/icu/registry.js";
import {
  retypeAtBoundary,
  toReactTranslationFn,
  type ErasedIntl,
  type ErasedReactTranslationFn,
  type UseErrorClientOptions,
} from "../react/internal.js";
import type {
  ClientMessages,
  LocalizedLinkProps,
  NextIntlConfig,
  NextNavigationAdapter,
} from "./types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;

const EXTERNAL_HREF_RE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/iu;
const URL_SCHEME_RE = /^[a-z][a-z\d+.-]*$/u;
const NAVIGABLE_SCHEMES: ReadonlySet<string> = new Set(["http", "https", "mailto", "tel"]);

/** True for absolute (`scheme:`) and protocol-relative (`//host`) hrefs. */
export const isExternalHref = (href: string): boolean => EXTERNAL_HREF_RE.test(href);

/**
 * True when `href` uses a scheme other than http(s)/mailto/tel (e.g. `javascript:`, `data:`).
 * Browsers ignore ASCII whitespace and control characters inside a scheme
 * (`"java\tscript:"`), so those are stripped before checking.
 */
export const isUnsafeHref = (href: string): boolean => {
  const colonIndex = href.indexOf(":");
  if (colonIndex === -1) return false;
  let scheme = "";
  for (const char of href.slice(0, colonIndex)) {
    if (char > " ") scheme += char;
  }
  scheme = scheme.toLowerCase();
  return URL_SCHEME_RE.test(scheme) && !NAVIGABLE_SCHEMES.has(scheme);
};

const warnUnsafeHref = (href: string): void => {
  // Inline (not a helper call) so production bundles drop the message.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  ) {
    console.warn(
      `[typedintl] Refusing to navigate to "${href}": only http(s), mailto, and tel URLs are allowed. The link was rendered without an href.`,
    );
  }
};

/**
 * A locale that is safe as one URL path segment: ASCII letters, digits, `-` and `_` only (`en`,
 * `pt-BR`, `zh_Hant`). Anything else (`/evil.example`, `\\host`, `..`, `%2F`) could turn the
 * prefixed href into a protocol-relative or traversing URL.
 */
const LOCALE_SEGMENT_RE = /^[\w-]+$/u;

/**
 * Prefix a root-relative `href` with `/{locale}` when no route table is available. A locale that is
 * not a plain path segment (see {@link LOCALE_SEGMENT_RE}) adds no prefix: it may come from the
 * request, and `/{locale}` must never become `//host`.
 */
export const prefixFallback = (href: string, locale?: string): string => {
  if (
    locale === undefined ||
    !LOCALE_SEGMENT_RE.test(locale) ||
    isExternalHref(href) ||
    !href.startsWith("/")
  ) {
    return href;
  }
  return href === "/" ? `/${locale}` : `/${locale}${href}`;
};

/**
 * Resolve the href a localized link or router call should use.
 *
 * - Unsafe schemes (`javascript:`, `data:`, ...) return `undefined` (and warn in development):
 *   React 18 does not block them, so the link renders without navigating.
 * - Other external, hash-only (`#top`), and query-only (`?page=2`) hrefs pass through unchanged.
 * - Everything else is localized with `localize`.
 */
export const resolveLocalizedHref = (
  href: string,
  localize: (pathname: string) => string,
): string | undefined => {
  if (isUnsafeHref(href)) {
    warnUnsafeHref(href);
    return undefined;
  }
  return isExternalHref(href) || href.startsWith("#") || href.startsWith("?")
    ? href
    : localize(href);
};

/**
 * `pathname` localized for `locale`. A link that switches to the default locale in `"as-needed"` mode
 * keeps its `/<locale>` prefix (`/en/checkout`): its unprefixed URL would send the visitor back to
 * the locale the proxy detects, while the prefixed one makes the proxy store the choice in the
 * cookie and redirect to the unprefixed URL.
 */
export const localizeHref = <TLocale extends string>(
  routes: LocalizedRouteHelpers<TLocale>,
  pathname: string,
  locale: TLocale,
  options: {
    readonly params?: Record<string, string> | undefined;
    /** Whether `locale` differs from the active one. */
    readonly switching: boolean;
  },
): string => {
  const { params, switching } = options;
  const href = routes.withLocale.unsafe(pathname, locale, params);
  if (!switching || routes.prefixMode !== "as-needed" || locale !== routes.defaultLocale) {
    return href;
  }
  // `/`, `/?q` and `/#h` keep their suffix after the bare prefix.
  const root = href === "/" || href.startsWith("/?") || href.startsWith("/#");
  return root
    ? `/${locale}${routes.trailingSlash ? "/" : ""}${href.slice(1)}`
    : `/${locale}${href}`;
};

/**
 * `getPathname()` for both entries: external hrefs pass through, others are localized, and unsafe
 * schemes (`javascript:`, `data:`, ... in any case) throw, since the result is typically handed to
 * `redirect()` or rendered.
 */
export const localizePathname = <TLocale extends string>(
  routes: LocalizedRouteHelpers<TLocale>,
  options: {
    readonly href: string;
    readonly locale: TLocale;
    readonly params?: Record<string, string> | undefined;
  },
): string => {
  const { href, locale, params } = options;
  if (isUnsafeHref(href)) {
    throw new Error(
      `[typedintl] getPathname(): refusing "${href}": only http(s), mailto, and tel URLs are allowed`,
    );
  }
  return isExternalHref(href) ? href : routes.withLocale.unsafe(href, locale, params);
};

/** Distinguish a built `LocalizedRoutes` object from its config. */
export const isLocalizedRoutes = <
  TLocale extends string,
  TPathnames extends Record<string, PathnameEntry<TLocale>>,
>(
  value: LocalizedRoutes<TLocale, TPathnames> | DefineLocalizedRoutesConfig<TLocale, TPathnames>,
): value is LocalizedRoutes<TLocale, TPathnames> => isObj(value) && isFn(value["withLocale"]);

/**
 * Render a localized `<a>` (or the adapter's `Link`) for both the client and server entries.
 *
 * @param props - Link props; `props.routes` overrides `boundRoutes`.
 * @param boundRoutes - Route table of a `createLocalizedNavigation` instance, if any.
 * @param activeLocale - Locale used when `props.locale` is omitted.
 * @param adapter - Optional Next.js adapter supplying a `Link` component.
 */
export function renderLocalizedLink<TLocale extends string>(
  props: LocalizedLinkProps<TLocale>,
  boundRoutes: LocalizedRouteHelpers<TLocale> | undefined,
  activeLocale: TLocale | undefined,
  adapter?: NextNavigationAdapter<TLocale>,
): ReactNode {
  const { href, locale, params, routes, prefetch, replace, scroll, shallow, ...anchorProps } =
    props;
  const activeRoutes = routes ?? boundRoutes;
  const requested = locale ?? activeLocale;
  const targetLocale = requested !== undefined && requested.length > 0 ? requested : undefined;
  const resolvedHref = resolveLocalizedHref(href, (pathname) =>
    activeRoutes && targetLocale !== undefined
      ? localizeHref(activeRoutes, pathname, targetLocale, {
          params,
          switching: targetLocale !== activeLocale,
        })
      : prefixFallback(pathname, targetLocale),
  );

  if (adapter?.Link && resolvedHref !== undefined) {
    return createElement(adapter.Link, {
      ...anchorProps,
      href: resolvedHref,
      ...(prefetch !== undefined && { prefetch }),
      ...(replace !== undefined && { replace }),
      ...(scroll !== undefined && { scroll }),
      ...(shallow !== undefined && { shallow }),
    });
  }
  return createElement("a", { ...anchorProps, href: resolvedHref });
}

/** Same well-known symbol as `core/define.ts`: the `createIntl` options of a `defineI18n` result. */
const I18N_SETUP = Symbol.for("typedintl.i18nSetup");

/** `createNextIntl` config with its generics erased. */
export type ErasedNextIntlConfig = NextIntlConfig<
  Record<string, object | undefined>,
  string,
  SyntaxAdapter
>;

/**
 * Normalize the two `createNextIntl` call forms: a config object, or a `defineI18n` result plus
 * routing options (its catalogs, `load`, syntax and fallbacks become the config).
 */
export function toNextIntlConfig(
  input: unknown,
  options: object | undefined,
): ErasedNextIntlConfig {
  const setup: unknown = isObj(input) ? Reflect.get(input, I18N_SETUP) : undefined;
  // The two overloads type both forms; `setup` is the createIntl options defineI18n stored.
  return retypeAtBoundary<ErasedNextIntlConfig>(isObj(setup) ? { ...setup, ...options } : input);
}

/** Same well-known symbol as `core/namespace.ts`: a namespace value's state. */
const NAMESPACE_HANDLE = Symbol.for("typedintl.namespace");

/** Whether `value` is a namespace (the import of a default-locale catalog module). */
const isNamespaceValue = (value: unknown): boolean =>
  (isObj(value) || isFn(value)) && Reflect.get(value, NAMESPACE_HANDLE) !== undefined;

/** Same well-known symbol as `namespace/runtime.ts`: only an instance of the namespace runtime has it. */
const EXPECT_NAMESPACES = Symbol.for("typedintl.expect");
/** Same well-known symbol as `core/intl.ts`: returns the instance's sibling pinned to a locale. */
const PIN_LOCALE = Symbol.for("typedintl.pinLocale");

/**
 * The instance of a `defineI18n` result in namespace mode (neither `messages` nor `load`: each
 * namespace is its catalog module), else `undefined`. Namespace mode keeps that one instance: its
 * store holds each namespace once per locale, every request reads it through a locale-pinned view,
 * and words are immutable, so requests can share them.
 *
 * @param input - The first argument of `createNextIntl`.
 * @returns The namespace runtime's instance.
 */
export function namespaceIntlOf(input: unknown): ErasedIntl | undefined {
  const intl: unknown = isObj(input) ? Reflect.get(input, "intl") : undefined;
  if (!isObj(intl) || !isFn(Reflect.get(intl, EXPECT_NAMESPACES))) return undefined;
  return retypeAtBoundary<ErasedIntl>(intl);
}

/**
 * The view of `intl` pinned to `locale` (sharing its store).
 *
 * @param intl - An instance.
 * @param locale - A configured locale.
 * @returns The view.
 */
export function pinnedView(intl: ErasedIntl, locale: string): ErasedIntl {
  const pin: unknown = Reflect.get(intl, PIN_LOCALE);
  const view: unknown = isFn(pin) ? pin(locale) : undefined;
  return isObj(view) ? retypeAtBoundary<ErasedIntl>(view) : intl;
}

export { errorBindingOf } from "../../core/error-binding.js";

export type { ErrorBindingLike, ErrorRegistry };

/** Throws the `RangeError` for a locale missing from `locales` (with the list in development). */
export function throwUnsupportedLocale(requested: string, locales: object): never {
  const message = `[typedintl] getTranslations(): unsupported locale "${requested}"`;
  // Inline dev check so production bundles keep only the short message.
  throw new RangeError(
    typeof process === "object" && typeof Deno !== "object" && process.env.NODE_ENV !== "production"
      ? `${message}. Expected one of: ${Object.keys(locales).join(", ")}.`
      : message,
  );
}

/** A loaded catalog: an ES module namespace object stands for its `default` export. */
const unwrapCatalog = (raw: unknown): Record<string, unknown> | undefined => {
  const data: unknown = isObj(raw) && Symbol.toStringTag in raw ? raw["default"] : raw;
  return isObj(data) ? data : undefined;
};

/** Whether `locale` is configured without a catalog, to be loaded through `config.load`. */
export const isLazyLocale = (config: ErasedNextIntlConfig, locale: string): boolean =>
  config.load !== undefined && Object.hasOwn(config.locales, locale) && !config.locales[locale];

/**
 * Each configured locale's `locales` map with its whole fallback chain in place (the locale, its
 * BCP 47 parents, `fallbackLocale`, `defaultLocale`), loading each lazy locale through
 * `config.load` once per process: catalogs are immutable, so requests share them and only the
 * locale-pinned instances are per request. A failed load is retried by the next call.
 *
 * @param config - The `createNextIntl` config.
 * @returns `locale` (a validated, configured locale) to its `locales` map.
 */
export function createCatalogCache(
  config: ErasedNextIntlConfig,
): (locale: string) => Promise<Readonly<Record<string, object | undefined>>> {
  const { load, locales, fallbackLocale, defaultLocale } = config;
  // Bounded: callers pass configured locales only (and chains hold configured locales).
  const loaded = new Map<string, Promise<object | undefined>>();
  const maps = new Map<string, Promise<Readonly<Record<string, object | undefined>>>>();
  const loadOne = (locale: string): Promise<object | undefined> => {
    let pending = loaded.get(locale);
    if (pending === undefined) {
      pending = Promise.resolve(load?.(locale)).then(unwrapCatalog);
      loaded.set(locale, pending);
      pending.catch(() => loaded.delete(locale));
    }
    return pending;
  };
  const lazyChain = (locale: string): string[] => {
    const chain = [locale];
    for (let at = locale.lastIndexOf("-"); at > 0; at = locale.lastIndexOf("-", at - 1)) {
      chain.push(locale.slice(0, at));
    }
    if (fallbackLocale !== undefined) chain.push(fallbackLocale);
    chain.push(defaultLocale);
    return [...new Set(chain)].filter((candidate) => isLazyLocale(config, candidate));
  };
  return (locale) => {
    let pending = maps.get(locale);
    if (pending === undefined) {
      const lazy = load === undefined ? [] : lazyChain(locale);
      pending =
        lazy.length === 0
          ? Promise.resolve(locales)
          : Promise.all(lazy.map((name) => loadOne(name))).then((catalogs) => {
              const map: Record<string, object | undefined> = { ...locales };
              for (const [index, name] of lazy.entries()) map[name] = catalogs[index];
              return map;
            });
      maps.set(locale, pending);
      pending.catch(() => maps.delete(locale));
    }
    return pending;
  };
}

/** The `namespaces` (dotted paths) of `catalog`, nested as in it; all of it without any. */
function pickNamespaces(
  catalog: Record<string, unknown>,
  namespaces: readonly string[] | undefined,
): Record<string, unknown> {
  if (namespaces === undefined) return catalog;
  let picked: Record<string, unknown> = {};
  for (const namespace of namespaces) {
    const path = namespace.split(".");
    let node: unknown = catalog;
    for (const segment of path) node = isObj(node) ? own(node, segment) : undefined;
    if (node !== undefined) {
      let wrapped: Record<string, unknown> = { [path.at(-1) ?? ""]: node };
      for (const segment of path.slice(0, -1).toReversed()) wrapped = { [segment]: wrapped };
      picked = mergeObj(picked, wrapped);
    }
  }
  return picked;
}

/** Stands for a lazy locale whose loader returned no catalog. */
const NO_CATALOG: Record<string, unknown> = {};

/** The memo key of a namespace selection: order and duplicates do not change what is picked. */
const namespacesKey = (namespaces: readonly string[] | undefined): string =>
  namespaces === undefined ? "*" : JSON.stringify([...new Set(namespaces)].toSorted());

/**
 * `getMessages` for both entries. Each result is computed once per loaded catalog (by identity),
 * locale and namespace set, and shared: the catalog walk and the precompiled-message lookup do not
 * run again on every request.
 *
 * @param config - The `createNextIntl` config.
 * @param localeFor - Validates the requested locale, or resolves the active / request one.
 * @param options - The entry's catalog cache, and the precompiled ICU messages of a catalog (server).
 * @returns `getMessages`.
 */
export function createGetMessages(
  config: ErasedNextIntlConfig,
  localeFor: (requested: string | undefined) => Promise<string>,
  options: {
    readonly catalogsFor?: ReturnType<typeof createCatalogCache> | undefined;
    readonly compiledOf?:
      | ((catalog: Record<string, unknown>) => Record<string, unknown>)
      | undefined;
  } = {},
): (options?: {
  readonly locale?: string | undefined;
  readonly namespaces?: readonly string[] | undefined;
}) => Promise<ClientMessages> {
  const { catalogsFor = createCatalogCache(config), compiledOf } = options;
  // Weak by catalog; within one, bounded by the locales and namespace sets the app asks for.
  const memo = new WeakMap<object, Map<string, ClientMessages>>();
  return async (request) => {
    const locale = await localeFor(request?.locale);
    // The client bundles every other catalog already (same `locales`): nothing to send.
    if (!isLazyLocale(config, locale)) return { locale, catalog: {} };
    const loaded = (await catalogsFor(locale))[locale];
    const source = isObj(loaded) ? loaded : NO_CATALOG;
    let results = memo.get(source);
    if (results === undefined) {
      results = new Map();
      memo.set(source, results);
    }
    const key = `${locale}\u0000${namespacesKey(request?.namespaces)}`;
    let messages = results.get(key);
    if (messages === undefined) {
      const catalog = pickNamespaces(source, request?.namespaces);
      const icu = compiledOf?.(catalog) ?? {};
      messages = Object.keys(icu).length > 0 ? { locale, catalog, icu } : { locale, catalog };
      results.set(key, messages);
    }
    return messages;
  };
}

/**
 * Registers the precompiled ICU messages that came with `getMessages()` output, so the parser-free
 * client formats them (the locale's own catalog chunk, which would register them, never loaded).
 */
export const seedCompiled = (icu: Readonly<Record<string, unknown>> | undefined): void => {
  if (icu)
    registerCompiled(
      retypeAtBoundary<Parameters<typeof registerCompiled>[0]>(icu),
      ICU_COMPILED_VERSION,
    );
};

/** The instance for a requested locale (`undefined`: the active or request locale), loaded. */
export type IntlFor = (requested: string | undefined) => Promise<ErasedIntl>;

/**
 * `getTranslations` for both entries: the instance from `intlFor`, scoped to the namespace. A
 * namespace value (the import of its catalog module) loads first in that instance's locale, and
 * `subtree` scopes below it.
 */
export const createGetTranslations =
  (intlFor: IntlFor) =>
  async (arg?: unknown, subtree?: string): Promise<ErasedReactTranslationFn> => {
    const isHandle = isNamespaceValue(arg);
    const options = !isHandle && isObj(arg) ? arg : undefined;
    const namespace: unknown =
      isHandle || typeof arg === "string" ? arg : options && Reflect.get(options, "namespace");
    const requested: unknown = options && Reflect.get(options, "locale");
    const intl = await intlFor(typeof requested === "string" ? requested : undefined);
    if (isNamespaceValue(namespace)) {
      const load: unknown = Reflect.get(intl, "loadNamespace");
      if (isFn(load)) await load(namespace);
      const scopeOf: unknown = Reflect.get(intl.t, "scope");
      return toReactTranslationFn(
        isFn(scopeOf) ? Reflect.apply(scopeOf, intl.t, [namespace, subtree]) : intl.t,
      );
    }
    return toReactTranslationFn(
      typeof namespace === "string" && namespace.length > 0 ? intl.t.scope(namespace) : intl.t,
    );
  };

/**
 * `getErrorClient` and `useErrorClient` for an `errors` binding (nothing without one).
 *
 * @param binding - The binding of the `defineI18n` result.
 * @param intlFor - Instance resolver of the entry.
 * @param useErrorClient - The entry's hook (the server one throws).
 * @returns The members to spread into the `createNextIntl` result.
 */
export function createErrorClients(
  binding: ErrorBindingLike | undefined,
  intlFor: IntlFor,
  useErrorClient: (binding: ErrorBindingLike, options?: UseErrorClientOptions) => unknown,
): object {
  if (binding === undefined) return {};
  return {
    getErrorClient: async (options?: { readonly locale?: string | undefined }) => {
      const client = binding.create(await intlFor(options?.locale));
      // A registry given as a loader is awaited, so the server renders its real messages.
      const preload: unknown = isObj(client) ? Reflect.get(client, "preload") : undefined;
      if (isFn(preload)) await Reflect.apply(preload, client, []);
      return client;
    },
    useErrorClient: (options?: UseErrorClientOptions) => useErrorClient(binding, options),
  };
}
