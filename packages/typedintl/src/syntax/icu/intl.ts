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
} from "../../core/define-types.js";
import type {
  CatalogObject,
  CreateIntlOptions,
  IntlInstance,
  SyntaxAdapter,
} from "../../core/types.js";

/**
 * `createIntl` from an ICU entry: `syntax` defaults to that entry's `icuSyntax`, so the built-in
 * simple syntax is not bundled (~0.6 KB gzip less than `createIntl` from `"@typedintl/core"`).
 */
export interface ICUCreateIntl {
  /**
   * Create an intl instance whose `syntax` defaults to `icuSyntax`. Same options and result as
   * `createIntl` from `"@typedintl/core"`.
   *
   * @param options - Locales, syntax (default `icuSyntax`), loader and missing-message behaviour.
   * @returns An instance with a typed `t`, locale switching, lazy loading and change subscription.
   * @example
   * ```ts
   * import { createIntl } from "@typedintl/core/syntax/icu";
   * const intl = createIntl({ defaultLocale: "en", locales: { en: { items: "{n, plural, one {# item} other {# items}}" } } });
   * ```
   */
  <
    TLocales extends Record<string, object | undefined>,
    TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
    TSyntax extends SyntaxAdapter = SyntaxAdapter<"icu">,
  >(
    options: CreateIntlOptions<TLocales, TDefaultLocale, TSyntax>,
  ): IntlInstance<NonNullable<TLocales[TDefaultLocale]>, keyof TLocales & string, TSyntax["id"]>;
}

/** Syntax id of an adapter type. */
type AdapterId<TSyntax> = TSyntax extends SyntaxAdapter<infer TId> ? TId : never;

/**
 * `unknown` when `config.syntax` is absent or names the adapter this `defineI18n` uses (`icuSyntax`
 * by default); otherwise a required `[typedintl] …` property naming the fix. Unlike the core
 * `defineI18n`, whose default is the simple syntax, `"simple"` is an error here too.
 */
type ICUSyntaxRequirement<TConfig, TSyntax> = TConfig extends {
  readonly syntax: infer TName extends string;
}
  ? AdapterId<TSyntax> extends TName
    ? unknown
    : {
        readonly [
          TKey in `[typedintl] config.syntax is "${TName}" but this defineI18n uses the "${AdapterId<TSyntax>}" syntax: ${TName extends "simple" ? 'use defineI18n from "@typedintl/core", or set config.syntax to "icu"' : "pass that syntax's adapter as the syntax option"}`
        ]: true;
      }
  : unknown;

/**
 * `defineI18n` from an ICU entry: `syntax` defaults to that entry's `icuSyntax`, so the built-in
 * simple syntax is not bundled (~0.6 KB gzip less than `defineI18n` from `"@typedintl/core"`).
 */
export interface ICUDefineI18n {
  /**
   * Same as `defineI18n` from `"@typedintl/core"`, except that `syntax` defaults to `icuSyntax`
   * (and only accepts an adapter). With React, bind the hooks with `createReactI18n(i18n)` from
   * `"@typedintl/core/providers/react"`.
   *
   * @param options - Config (or inline locales), `messages`, `load`, `syntax` (default
   * `icuSyntax`), `errors`, `persist`, `onMissing`.
   * @returns The i18n object.
   * @example
   * ```ts
   * import { defineI18n } from "@typedintl/core/syntax/icu";
   * export const i18n = defineI18n({ messages: { hi: "Hi {name}" }, locales: ["en", "de"] });
   * ```
   */
  <
    // oxlint-disable-next-line typescript/no-generated-empty-object-type -- No keys on purpose: string scopes are not typed
    const TCatalog extends CatalogObject = Record<never, never>,
    const TConfig extends I18nConfig | undefined = undefined,
    const TLocales extends readonly string[] = never,
    const TDefault extends string = never,
    const TLoad extends CatalogSource<TCatalog> = CatalogSource<TCatalog>,
    const TSyntax extends SyntaxAdapter = SyntaxAdapter<"icu">,
    const TErrors extends ErrorBindingLike = never,
  >(
    options: DefineI18nOptions<TCatalog, TConfig, TLocales, TDefault, TLoad, TSyntax, TErrors> &
      ICUSyntaxRequirement<TConfig, TSyntax> &
      ErrorsNamespaceRequirement<TConfig, TErrors> &
      ErrorsRequirement<TCatalog, TErrors, ResolvedSyntax<TConfig, TSyntax>>,
  ): I18n<
    TCatalog,
    ResolvedLocale<TConfig, TLocales, TDefault, TLoad>,
    ResolvedDefault<TConfig, TLocales, TDefault>,
    ResolvedSyntax<TConfig, TSyntax>,
    RegistryOfBinding<TErrors>
  >;
}
