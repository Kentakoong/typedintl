import type { AnchorHTMLAttributes, ComponentType, ReactNode } from "react";
import type {
  CreateIntlOptions,
  IntlInstance,
  LookupPath,
  ScopePaths,
  SyntaxAdapter,
  TranslationFn,
} from "../../core/index.js";
import type { LocalizedRoutes, PathnameEntry, PrefixMode } from "../../seo/index.js";

export interface NextRouterLike {
  push(href: string, options?: Record<string, unknown>): void;
  replace(href: string, options?: Record<string, unknown>): void;
  prefetch?(href: string, options?: Record<string, unknown>): void;
  back?(): void;
  forward?(): void;
  refresh?(): void;
}

export interface NextNavigationAdapter<TLocale extends string = string> {
  readonly Link?: ComponentType<{ readonly href: string } & Record<string, unknown>> | undefined;
  readonly usePathname?: (() => string) | undefined;
  readonly useRouter?: (() => NextRouterLike) | undefined;
  readonly getLocale?: (() => TLocale | undefined) | undefined;
  readonly onLocaleChange?: ((locale: TLocale) => void) | undefined;
}

export interface LocalizedLinkProps<TLocale extends string = string> extends Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href"
> {
  readonly href: string;
  readonly locale?: TLocale | undefined;
  readonly params?: Record<string, string> | undefined;
  readonly routes?: LocalizedRoutes<TLocale> | undefined;
  readonly prefetch?: boolean | null | undefined;
  readonly replace?: boolean | undefined;
  readonly scroll?: boolean | undefined;
  readonly shallow?: boolean | undefined;
}

export interface LocalizedRouterNavigateOptions<TLocale extends string = string> {
  readonly locale?: TLocale | undefined;
  readonly params?: Record<string, string> | undefined;
  readonly scroll?: boolean | undefined;
  readonly [key: string]: unknown;
}

export interface LocalizedRouter<TLocale extends string = string> {
  push(href: string, options?: LocalizedRouterNavigateOptions<TLocale>): void;
  replace(href: string, options?: LocalizedRouterNavigateOptions<TLocale>): void;
  prefetch(href: string, options?: LocalizedRouterNavigateOptions<TLocale>): void;
  back(): void;
  forward(): void;
  refresh(): void;
}

export interface LocalizedNavigation<
  TLocale extends string = string,
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
> {
  readonly routes: LocalizedRoutes<TLocale, TPathnames>;
  readonly Link: ComponentType<LocalizedLinkProps<TLocale>>;
  readonly usePathname: () => string;
  readonly useRouter: () => LocalizedRouter<TLocale>;
  readonly getPathname: (options: {
    readonly href: string;
    readonly locale: TLocale;
    readonly params?: Record<string, string> | undefined;
  }) => string;
}

export interface GetTranslationsFn<
  TCatalog,
  TLocale extends string = string,
  TSyntaxId extends string = "simple",
> {
  (): Promise<TranslationFn<TCatalog, TSyntaxId>>;
  <TScope extends ScopePaths<TCatalog>>(
    namespace: TScope,
  ): Promise<TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>>;
  (options: {
    readonly locale?: TLocale | undefined;
    readonly namespace?: undefined;
  }): Promise<TranslationFn<TCatalog, TSyntaxId>>;
  <TScope extends ScopePaths<TCatalog>>(options: {
    readonly locale?: TLocale | undefined;
    readonly namespace: TScope;
  }): Promise<TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>>;
}

export interface NextIntlConfig<
  TLocales extends Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
  TPathnames extends Record<string, PathnameEntry<keyof TLocales & string>> = Record<
    string,
    PathnameEntry<keyof TLocales & string>
  >,
> extends CreateIntlOptions<TLocales, TDefaultLocale, TSyntax> {
  readonly routes?: LocalizedRoutes<keyof TLocales & string, TPathnames> | undefined;
  readonly prefixMode?: PrefixMode | undefined;
  readonly pathnames?: TPathnames | undefined;
  readonly resolveLocale?: (() => string | undefined | Promise<string | undefined>) | undefined;
  readonly navigation?: NextNavigationAdapter<keyof TLocales & string> | undefined;
}

export interface NextIntlInstance<
  TCatalog,
  TLocale extends string,
  TSyntaxId extends string = "simple",
  TPathnames extends Record<string, PathnameEntry<TLocale>> = Record<
    string,
    PathnameEntry<TLocale>
  >,
> extends LocalizedNavigation<TLocale, TPathnames> {
  readonly getTranslations: GetTranslationsFn<TCatalog, TLocale, TSyntaxId>;
  readonly getLocale: () => Promise<TLocale>;
  readonly setRequestLocale: (locale: TLocale) => void;
  readonly IntlProvider: ComponentType<{
    readonly intl?: IntlInstance<TCatalog, TLocale, TSyntaxId> | undefined;
    readonly locale?: TLocale | undefined;
    readonly now?: Date | number | undefined;
    readonly children?: ReactNode;
  }>;
  readonly useTranslations: {
    (): TranslationFn<TCatalog, TSyntaxId>;
    <TScope extends ScopePaths<TCatalog>>(
      namespace: TScope,
    ): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>;
    (promise: Promise<unknown>): TranslationFn<TCatalog, TSyntaxId>;
    <TScope extends ScopePaths<TCatalog>>(
      namespace: TScope,
      promise: Promise<unknown>,
    ): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>;
  };
  readonly useLocale: () => readonly [TLocale, (locale: TLocale) => Promise<void>];
}
