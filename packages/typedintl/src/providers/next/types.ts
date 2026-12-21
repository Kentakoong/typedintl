import type { AnchorHTMLAttributes, ComponentType, ReactNode } from "react";
import type {
  CreateIntlOptions,
  IntlInstance,
  LookupPath,
  Namespace,
  RegisteredCatalog,
  RegisteredLocale,
  RegisteredSyntax,
  ScopePaths,
  SyntaxAdapter,
} from "../../core/index.js";
import type { ErrorClient } from "../../errors/client-types.js";
import type { ErrorRegistry } from "../../errors/registry/types.js";
import type {
  LocalizedRouteHelpers,
  LocalizedRoutes,
  PathnameEntry,
  PrefixMode,
} from "../../seo/index.js";
import type { ReactTranslationFn } from "../react/index.js";
import type { UseErrorClientOptions } from "../react/internal.js";

/** The subset of Next.js's `useRouter()` result the localized router delegates to. */
export interface NextRouterLike {
  push(href: string, options?: object): void;
  replace(href: string, options?: object): void;
  prefetch?(href: string, options?: object): void;
  back?(): void;
  forward?(): void;
  refresh?(): void;
}

/** Next.js primitives injected into the localized navigation. */
export interface NextNavigationAdapter<TLocale extends string = string> {
  /** Link component to render, usually `next/link`. Defaults to a plain `<a>`. */
  readonly Link?: ComponentType<{ readonly href: string } & Record<string, unknown>> | undefined;
  /** Pathname hook override; defaults to `usePathname` from `next/navigation` in the client entry. */
  readonly usePathname?: (() => string) | undefined;
  /** Router hook override; defaults to `useRouter` from `next/navigation` in the client entry. */
  readonly useRouter?: (() => NextRouterLike) | undefined;
  /**
   * Locale for links and the router. Client: used where no `<IntlProvider>` is above. Server:
   * consulted before the request locale (return `undefined` to fall back to it). `createNextIntl`
   * uses yours when given, else its own (the client instance's locale, or the request locale).
   */
  readonly getLocale?: (() => TLocale | undefined) | undefined;
  /** Called after the router navigates with an explicit, different `locale`. */
  readonly onLocaleChange?: ((locale: TLocale) => void) | undefined;
}

/** Props for the localized `Link` components. All other anchor attributes pass through. */
export interface LocalizedLinkProps<TLocale extends string = string> extends Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href"
> {
  /**
   * Internal pathname to localize: a route key (`"/users/[id]"` with `params`), a concrete path
   * (`"/users/7"`) or the current `usePathname()`. External / hash / query hrefs pass through
   * unchanged. Schemes other than http(s), mailto, and tel (e.g. `javascript:`) render without an
   * `href`. Not checked against the route table, so a typo compiles: use `routes.withLocale()` for a
   * href whose key and params are type-checked.
   */
  readonly href: string;
  /** Target locale. Defaults to the active (client) or request (server) locale. */
  readonly locale?: TLocale | undefined;
  /** Values for dynamic segments such as `[id]`. */
  readonly params?: Record<string, string> | undefined;
  /** Route table to localize with, overriding the bound one. */
  readonly routes?: LocalizedRouteHelpers<TLocale> | undefined;
  /** Forwarded to the adapter `Link` (Next.js `prefetch`). */
  readonly prefetch?: boolean | null | undefined;
  /** Forwarded to the adapter `Link` (Next.js `replace`). */
  readonly replace?: boolean | undefined;
  /** Forwarded to the adapter `Link` (Next.js `scroll`). */
  readonly scroll?: boolean | undefined;
  /** Forwarded to the adapter `Link` (Pages Router `shallow`). */
  readonly shallow?: boolean | undefined;
}

/** Options for {@link LocalizedRouter} navigation methods. Extra keys go to the Next router. */
export interface LocalizedRouterNavigateOptions<TLocale extends string = string> {
  /** Target locale; when it differs from the active one, the locale is switched too. */
  readonly locale?: TLocale | undefined;
  /** Values for dynamic segments such as `[id]`. */
  readonly params?: Record<string, string> | undefined;
  /** Forwarded to the Next router. */
  readonly scroll?: boolean | undefined;
  readonly [key: string]: unknown;
}

/** Locale-aware wrapper around the Next.js router. Unsafe-scheme hrefs are ignored. */
export interface LocalizedRouter<TLocale extends string = string> {
  /** Navigate to the localized `href`, adding a history entry. */
  push(href: string, options?: LocalizedRouterNavigateOptions<TLocale>): void;
  /** Navigate to the localized `href`, replacing the current history entry. */
  replace(href: string, options?: LocalizedRouterNavigateOptions<TLocale>): void;
  /** Prefetch the localized `href` (no-op without an adapter router). */
  prefetch(href: string, options?: LocalizedRouterNavigateOptions<TLocale>): void;
  /** Go back in history. */
  back(): void;
  /** Go forward in history. */
  forward(): void;
  /** Refresh the current route (no-op without an adapter router). */
  refresh(): void;
}

/** Navigation helpers bound to a localized route table. */
export interface LocalizedNavigation<
  TLocale extends string = string,
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
> {
  /** The bound route table. */
  readonly routes: LocalizedRoutes<TLocale, TPathnames>;
  /**
   * Link that localizes `href` with the bound routes. Without a `locale` prop it uses the active
   * locale: on the client the nearest `<IntlProvider>`'s; in Server Components the request locale,
   * which must already be known when the link renders: set it with `setRequestLocale()` in the
   * layout or page (or await `getLocale()` / `getTranslations()` there first), else the link falls
   * back to the default locale. A link that switches to the default locale in `"as-needed"` mode
   * keeps the `/<locale>` prefix, so the proxy records the switch in the cookie.
   */
  readonly Link: ComponentType<LocalizedLinkProps<TLocale>>;
  /** Current pathname with the locale prefix removed (client only; throws on the server). */
  readonly usePathname: () => string;
  /** Locale-aware router (client only; throws on the server). */
  readonly useRouter: () => LocalizedRouter<TLocale>;
  /**
   * Localize `href` for `locale` without rendering (e.g. for `redirect()`). External http(s),
   * mailto and tel URLs pass through. Like `Link`, `href` is any pathname and is not checked
   * against the route table; `routes.withLocale()` is the type-checked form.
   *
   * @throws Error for unsafe schemes (`javascript:`, `data:`, ...).
   */
  readonly getPathname: (options: {
    readonly href: string;
    readonly locale: TLocale;
    readonly params?: Record<string, string> | undefined;
  }) => string;
}

/**
 * Async translation-function factory for Server Components, `generateMetadata`, and
 * `"use cache"` functions.
 */
export interface GetTranslationsFn<
  TCatalog = RegisteredCatalog,
  TLocale extends string = RegisteredLocale,
  TSyntaxId extends string = RegisteredSyntax,
> {
  /**
   * Translations of a namespace (the import of its default-locale catalog module) in the request
   * locale, loaded first.
   */
  <TWords>(namespace: Namespace<TWords>): Promise<ReactTranslationFn<TWords, TSyntaxId>>;
  /** Translations of a namespace below `subtree`, e.g. `getTranslations(checkout, "payment")`. */
  <TWords, const TSubtree extends ScopePaths<TWords>>(
    namespace: Namespace<TWords>,
    subtree: TSubtree,
  ): Promise<ReactTranslationFn<LookupPath<TWords, TSubtree>, TSyntaxId>>;
  /** Translations of a namespace in an explicit `locale` (does not change the request locale). */
  <TWords>(options: {
    readonly locale?: TLocale | undefined;
    readonly namespace: Namespace<TWords>;
  }): Promise<ReactTranslationFn<TWords, TSyntaxId>>;
  /** Translations for the request locale. */
  (): Promise<ReactTranslationFn<TCatalog, TSyntaxId>>;
  /** Translations for the request locale, scoped to `namespace`. */
  <TScope extends ScopePaths<TCatalog>>(
    namespace: TScope,
  ): Promise<ReactTranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>>;
  /** Translations for an explicit `locale` (does not change the request locale). */
  (options: {
    readonly locale?: TLocale | undefined;
    readonly namespace?: undefined;
  }): Promise<ReactTranslationFn<TCatalog, TSyntaxId>>;
  /** Translations for an explicit `locale`, scoped to `namespace`. */
  <TScope extends ScopePaths<TCatalog>>(options: {
    readonly locale?: TLocale | undefined;
    readonly namespace: TScope;
  }): Promise<ReactTranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>>;
}

/** Configuration for `createNextIntl` (both the client and server entries). */
export interface NextIntlConfig<
  TLocales extends Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
  TPathnames extends Record<string, PathnameEntry<keyof TLocales & string>> = Record<
    string,
    PathnameEntry<keyof TLocales & string>
  >,
> extends Omit<CreateIntlOptions<TLocales, TDefaultLocale, TSyntax>, "locale"> {
  /** Prebuilt route table. When omitted, one is built from `locales`, `prefixMode`, `pathnames`. */
  readonly routes?: LocalizedRoutes<keyof TLocales & string, TPathnames> | undefined;
  /** URL prefix strategy for the generated route table. Defaults to `"as-needed"`. */
  readonly prefixMode?: PrefixMode | undefined;
  /** Localized pathnames for the generated route table. */
  readonly pathnames?: TPathnames | undefined;
  /**
   * Server only. Read the locale from Next 15+ root params when `setRequestLocale()` was not
   * called (and no `runWithLocale()` scope is active). Import `next/root-params` lazily so
   * the package keeps working on Next 14, where that module does not exist. Unsupported
   * values fall through to `resolveLocale`. Ignored by the client entry.
   *
   * @example
   * ```ts
   * getRootParamLocale: () => import("next/root-params").then((rootParams) => rootParams.locale()),
   * ```
   */
  readonly getRootParamLocale?:
    | (() => string | undefined | Promise<string | undefined>)
    | undefined;
  /**
   * Server only. Last-resort locale resolver (e.g. from headers or cookies), consulted after
   * `getRootParamLocale`. Unsupported values fall back to `defaultLocale`. Ignored by the
   * client entry.
   */
  readonly resolveLocale?: (() => string | undefined | Promise<string | undefined>) | undefined;
  /** Next.js primitives for `Link`, `usePathname`, and `useRouter`. */
  readonly navigation?: NextNavigationAdapter<keyof TLocales & string> | undefined;
}

/**
 * A `defineI18n` result (from `"@typedintl/core"` or `"@typedintl/core/providers/react"`) passed to
 * `createNextIntl(i18n, options)`: its catalogs, loaders, syntax and locales are reused.
 */
export interface NextI18nSource<
  TCatalog,
  TLocale extends string,
  TSyntaxId extends string,
  TRegistry extends ErrorRegistry = never,
> {
  /** The intl instance; its types carry the catalog, locales and syntax. */
  readonly intl: IntlInstance<TCatalog, TLocale, TSyntaxId>;
  /** Supported locales. */
  readonly locales: readonly TLocale[];
  /** Error client of a `defineI18n({ errors })` result; its binding is carried over. */
  readonly errors?: ErrorClient<TRegistry> | undefined;
}

/**
 * `getErrorClient` and `useErrorClient` when the `defineI18n` result passed to `createNextIntl`
 * has an `errors` binding, else `unknown`.
 */
export type NextErrorsPart<TRegistry, TLocale extends string> = [TRegistry] extends [never]
  ? unknown
  : TRegistry extends ErrorRegistry
    ? {
        /**
         * Error client in the request locale (server) or the client instance's locale (client),
         * or in an explicit `locale`; its catalog is loaded first. For Server Components,
         * route handlers and server actions.
         */
        readonly getErrorClient: (options?: {
          readonly locale?: TLocale | undefined;
        }) => Promise<ErrorClient<TRegistry>>;
        /**
         * Client-only: the error client of the nearest `IntlProvider`'s locale, recreated when the
         * locale changes (throws on the server; use `getErrorClient()` there). Never suspends
         * by default and starts no load at mount: for a registry given as a loader it renders
         * again when the registry arrives, after the client's first use or `preload()` started
         * the load. `{ suspense: true }` waits for it (React 19).
         */
        readonly useErrorClient: (options?: UseErrorClientOptions) => ErrorClient<TRegistry>;
      }
    : unknown;

/** Routing and locale options of `createNextIntl(i18n, options)`. */
export type NextIntlOptions<
  TLocale extends string,
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
> = Pick<
  NextIntlConfig<Record<TLocale, object | undefined>, TLocale, SyntaxAdapter, TPathnames>,
  | "routes"
  | "prefixMode"
  | "pathnames"
  | "getRootParamLocale"
  | "resolveLocale"
  | "navigation"
  | "timeZone"
>;

/**
 * A locale's catalog, or some of its namespaces, for a client `<IntlProvider messages>`: what
 * `getMessages()` returns. Plain data, so a Server Component can pass it as a prop.
 */
export interface ClientMessages<TLocale extends string = string> {
  /** Locale of `catalog`. */
  readonly locale: TLocale;
  /** The messages, nested as in the catalog. */
  readonly catalog: Readonly<Record<string, unknown>>;
  /**
   * Precompiled ICU messages of `catalog`, when the typedintl build plugin compiled it, so the client
   * formats them without the ICU parser.
   */
  readonly icu?: Readonly<Record<string, unknown>> | undefined;
}

/** What `createNextIntl` returns; the same shape on the client and the server. */
export interface NextIntlInstance<
  TCatalog,
  TLocale extends string,
  TSyntaxId extends string = "simple",
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
> extends LocalizedNavigation<TLocale, TPathnames> {
  /** Async translations for Server Components; validates explicit locales. */
  readonly getTranslations: GetTranslationsFn<TCatalog, TLocale, TSyntaxId>;
  /** The request locale (server) or the client instance's locale (client). */
  readonly getLocale: () => Promise<TLocale>;
  /**
   * Server: the request locale's (or `locale`'s) messages for `<IntlProvider messages>`: the whole
   * catalog, or only `namespaces`, so client components can render a lazily loaded locale on the
   * server without bundling every locale into the client. An empty catalog for a locale bundled in
   * `locales`. Client: rejects (a server API).
   *
   * Pass the `namespaces` your client components use: whatever is returned is serialized into the
   * page for every request. Each result is computed once per catalog, locale and namespace set
   * (in any order) and shared between requests, so treat it as read-only.
   *
   * @example
   * ```tsx
   * // app/[locale]/layout.tsx (Server Component)
   * <Providers messages={await getMessages({ namespaces: ["common", "checkout"] })}>
   * ```
   */
  readonly getMessages: (options?: {
    readonly locale?: TLocale | undefined;
    readonly namespaces?: readonly ScopePaths<TCatalog>[] | undefined;
  }) => Promise<ClientMessages<TLocale>>;
  /**
   * Server: pin the locale for the current request. Throws a `RangeError` for a locale the config
   * does not list (check `params.locale` first, e.g. call `notFound()`), and an `Error` outside an
   * RSC request or in a conflicting `runWithLocale()` scope. Client: switch the client instance's
   * locale in the browser; a no-op during server rendering, where the instance is shared between
   * requests (use `<IntlProvider locale>`).
   */
  readonly setRequestLocale: (locale: TLocale) => void;
  /**
   * Client: `<IntlProvider>` bound to the client instance. Server: throws, like the module-level
   * `IntlProvider`: render it from a `"use client"` module, which gets the client build.
   */
  readonly IntlProvider: ComponentType<{
    /** Override the bound intl instance. */
    readonly intl?: IntlInstance<TCatalog, TLocale, TSyntaxId> | undefined;
    /** Controlled locale; defaults to the locale of `messages`. */
    readonly locale?: TLocale | undefined;
    /**
     * Messages from `getMessages()` on the server. When their locale is loaded lazily, the subtree
     * renders with them (on the server too) through an instance of its own, so requests never share
     * it. Ignored when the locale's catalog is bundled in `locales`.
     */
    readonly messages?: ClientMessages<TLocale> | undefined;
    /** Fixed "current time" for `useNow()`. */
    readonly now?: Date | number | undefined;
    /** The subtree that can use the hooks. */
    readonly children?: ReactNode;
  }>;
  /**
   * Client-only `useTranslations` typed against the catalog, or against a namespace's words
   * (throws on the server).
   */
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
  /** Client-only `useLocale` typed against the locales (throws on the server). */
  readonly useLocale: () => readonly [TLocale, (locale: TLocale) => Promise<void>];
}
