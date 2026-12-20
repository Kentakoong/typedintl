import type {
  ErrorBinding,
  ErrorClient,
  ErrorClientIntl,
  ErrorNamespaces,
} from "../errors/client-types.js";
import type { CheckErrorCatalog } from "../errors/messages.js";
import type { ErrorRegistry } from "../errors/registry/types.js";
import type { ParseICUParams } from "../syntax/icu/types.js";
import type { ResolvedSource, SourceSetup } from "./glob.js";
import type { LoadErrorHandler } from "./persist.js";
import type {
  CatalogLoader,
  CatalogObject,
  IntlInstance,
  LocaleShape,
  LookupPath,
  MaxDepth,
  MissingBehavior,
  MissingTranslationEvent,
  Namespace,
  ScopePaths,
  StrictParams,
  SyntaxAdapter,
} from "./types.js";

/** Built-in message syntaxes a config can name. */
export type SyntaxName = "icu" | "simple" | "i18next";

/**
 * The part of `typedintl.config.ts` that `defineI18n` reads. `defineConfig` from
 * `@typedintl/core/config` returns a superset of this (the CLI options).
 */
export interface I18nConfig {
  /** Supported locales. The first one is the default unless `defaultLocale` is set. */
  readonly locales: readonly string[];
  /** Default locale; must be one of `locales`. @default locales[0] */
  readonly defaultLocale?: string | undefined;
  /**
   * Message syntax of the catalogs. `defineI18n` only bundles `"simple"`: for `"icu"` or
   * `"i18next"`, also pass the adapter as its `syntax` option (required by its types).
   *
   * @default "simple"
   */
  readonly syntax?: SyntaxName | undefined;
  /**
   * Where catalogs live: a pattern such as `"src/i18n/locales/{locale}/{namespace}.ts"` (or
   * namespace first, `"locales/{namespace}/{locale}.ts"`, where the folder path is the namespace),
   * a list of `{ pattern }` entries, globs, or a per-locale glob map. `glob()` and
   * `catalogFromGlob()` read the pattern forms to split module paths into locale and namespace.
   */
  readonly catalogs?:
    | string
    | readonly CatalogPatternEntry[]
    | readonly string[]
    | Readonly<Record<string, string | readonly string[]>>
    | undefined;
  /** Namespaces left out of the base bundle; load them with `intl.loadNamespace(name)`. */
  readonly lazy?: readonly string[] | undefined;
  /**
   * Error contract settings shared with the CLI. `namespace` is the catalog section holding error
   * messages, or several tried in order; `defineI18n` requires `bindErrors(registry, { namespace })`
   * to name the same. A list of `{ registry, namespace }` entries checks several registries (an
   * app that talks to two APIs); `defineI18n` then accepts a binding that reads any entry's
   * namespace.
   *
   * @default { namespace: "errors" }
   */
  readonly errors?: ErrorsConfig | readonly ErrorsConfigEntry[] | undefined;
}

/** The error contract settings of a config (see {@link I18nConfig.errors}). */
export interface ErrorsConfig {
  /** Registry file the CLI checks the catalogs against (`.json`, or a module exporting a registry). */
  readonly registry?: string | undefined;
  /** Catalog namespace of the error messages, or several tried in order. @default "errors" */
  readonly namespace?: string | readonly string[] | undefined;
}

/** One registry of a config that checks several. */
export interface ErrorsConfigEntry extends ErrorsConfig {
  /** Registry file. */
  readonly registry: string;
}

/**
 * Locale union of a config, an `I18n` object or anything else with a `locales` list.
 *
 * @example
 * ```ts
 * export type Locale = LocaleOf<typeof i18n>; // "en" | "de"
 * ```
 */
export type LocaleOf<TSource> = TSource extends {
  readonly locales: readonly (infer TLocale extends string)[];
}
  ? TLocale
  : never;

/** Default locale of a config (`defaultLocale`, else the first of `locales`) or `I18n` object. */
export type DefaultLocaleOf<TSource> = TSource extends {
  readonly defaultLocale: infer TDefault extends string;
}
  ? TDefault
  : TSource extends { readonly locales: readonly [infer TFirst extends string, ...unknown[]] }
    ? TFirst
    : LocaleOf<TSource>;

/** Syntax id typed by a syntax name or adapter. */
type SyntaxIdOf<TSyntax> =
  TSyntax extends SyntaxAdapter<infer TId> ? TId : TSyntax extends SyntaxName ? TSyntax : "simple";

/**
 * One entry of a `catalogs` list: a pattern, as the string form, for apps whose catalogs follow
 * several layouts (such as a default locale in `.ts` and the others in `.json`).
 */
export interface CatalogPatternEntry {
  /** `{locale}/{namespace}` or `{namespace}/{locale}` pattern (see `CatalogPattern`). */
  readonly pattern: string;
}

/** Bundler glob result wrapped by `glob()`; `defineI18n` splits it into locales and namespaces. */
export interface GlobSource {
  /** Brand checked by `defineI18n`. */
  readonly kind: "typedintl/glob";
  /** `import.meta.glob(...)` result: module path → module (eager) or `() => Promise<module>`. */
  readonly modules: Readonly<Record<string, unknown>>;
  /** Pattern(s) overriding `config.catalogs`. */
  readonly pattern?: string | readonly (string | CatalogPatternEntry)[] | undefined;
  /** Lazy namespaces overriding `config.lazy`. */
  readonly lazy?: readonly string[] | undefined;
  /** Splits `modules` into locales and namespaces (set by `glob()`). */
  readonly resolve: (source: GlobSource, setup: SourceSetup) => ResolvedSource;
}

/** Dynamic import of one whole locale catalog, e.g. `() => import("./locales/de")`. */
export type LazyCatalog = () => Promise<unknown>;

/**
 * Where non-default locales come from:
 * - `glob(import.meta.glob(["./locales/*\/*.ts", "!./locales/en/**
 * `namespaces()` of `@typedintl/core/namespace`, as `defineI18n`'s `load`: the app's namespaces
 * are its catalog modules, and each loads its words per locale through its import.
 */
export interface NamespacesSource {
  readonly kind: "typedintl/namespaces";
  /**
   * The source for the app's locales.
   *
   * @internal
   */
  readonly resolve: (locales: readonly string[], defaultLocale: string) => ResolvedSource;
}

/**"]))`: one module per locale
 *   and namespace (the default locale comes from `messages`);
 * - a map of locale → catalog (eager) or `() => import(...)` (lazy);
 * - a `CatalogLoader` function `(locale, namespace?) => catalog`.
 */
export type CatalogSource<TCatalog = CatalogObject> =
  | GlobSource
  | NamespacesSource
  | CatalogLoader
  | { readonly [locale: string]: LocaleShape<TCatalog> | LazyCatalog };

/**
 * Locale keys of a `load` map: `string` for a glob (its locales are only known at runtime),
 * `never` for a loader function (declare `locales` in the config).
 */
export type LoadKeys<TLoad> = [TLoad] extends [GlobSource]
  ? string
  : [TLoad] extends [CatalogLoader | NamespacesSource]
    ? never
    : string extends keyof TLoad
      ? never
      : keyof TLoad & string;

/** What `defineI18n` accepts as `errors`: the result of `bindErrors(registry, options)`. */
export interface ErrorBindingLike {
  /** The registry. */
  readonly registry: ErrorRegistry;
  /** Catalog namespace(s) of the error messages: names or namespace values. */
  readonly namespace?: ErrorNamespaces | undefined;
  /**
   * Create the error client for an intl instance.
   *
   * @param intl - The intl instance.
   * @returns The error client.
   */
  create(this: void, intl: ErrorClientIntl): unknown;
}

/** Options for SPA persistence of the chosen locale. */
export interface PersistOptions {
  /** Where the locale is stored. @default "localStorage" */
  readonly storage?: "localStorage" | "cookie" | undefined;
  /** Storage key or cookie name. Matches the server's default cookie name. @default "locale" */
  readonly key?: string | undefined;
  /** Cookie lifetime in seconds (cookie storage only). @default 31536000 (one year) */
  readonly maxAge?: number | undefined;
  /**
   * Cookie `Domain`, e.g. `".example.com"` to share the choice with subdomains (cookie storage
   * only). Use the server's value, so both write the same cookie.
   * @default undefined (this host only)
   */
  readonly domain?: string | undefined;
  /** Cookie `Path` (cookie storage only). @default "/" */
  readonly path?: string | undefined;
  /** Add the cookie's `Secure` attribute (cookie storage only). @default false */
  readonly secure?: boolean | undefined;
  /**
   * Cookie `SameSite` attribute (cookie storage only). `"None"` needs `secure: true`: browsers
   * reject the cookie otherwise, so `defineI18n` throws a `TypeError`, as the server presets do for
   * a name, path or domain that is not valid in a cookie.
   * @default "Lax"
   */
  readonly sameSite?: "Lax" | "Strict" | "None" | undefined;
  /**
   * Store the locale `ready()` starts in (the stored one, the browser's, or the default). `false`
   * stores only later changes (`setLocale`, a language the user picks), so a visitor who never
   * picks one keeps following the browser's languages. The last pick made while `ready()` still
   * loads its first locale (`setLocale` with any configured locale, the one active before included)
   * is stored once that load settles, also when it fails, if it is then the active locale: a pick
   * whose own load failed is not.
   * @default true
   */
  readonly initial?: boolean | undefined;
}

/** `"localStorage"`, `"cookie"`, options, or `false` to keep the choice in memory only. */
export type PersistOption = "localStorage" | "cookie" | false | PersistOptions;

/** Options for `defineI18n`. Pass `config` or the inline `locales`/`defaultLocale`/`syntax`. */
export interface DefineI18nOptions<
  TCatalog extends CatalogObject,
  TConfig extends I18nConfig | undefined,
  TLocales extends readonly string[],
  TDefault extends string,
  TLoad extends CatalogSource<TCatalog>,
  TSyntax extends "simple" | SyntaxAdapter,
  TErrors extends ErrorBindingLike = never,
> {
  /** The object exported by `typedintl.config.ts` (from `defineConfig`). */
  readonly config?: TConfig;
  /** Supported locales when there is no `config`. @default ["en", ...keys of a `load` map] */
  readonly locales?: TLocales;
  /** Default locale when there is no `config`. @default locales[0] ?? "en" */
  readonly defaultLocale?: TDefault;
  /**
   * Message syntax adapter. Only `"simple"` is built in, so the ICU parser is never bundled
   * unless you opt in: `icuSyntax` from `"@typedintl/core/syntax/icu"` or `i18nextSyntax` from
   * `"@typedintl/core/syntax/i18next"`.
   * Required when `config.syntax` is `"icu"` or `"i18next"`, and its id must match. `defineI18n`
   * from `"@typedintl/core/syntax/icu"` defaults to `icuSyntax` instead and does not bundle the
   * simple syntax.
   *
   * @default "simple"
   */
  readonly syntax?: TSyntax;
  /**
   * Error registry bound with `bindErrors` from `"@typedintl/core/errors"`. The default catalog's
   * errors section is checked against it, and `i18n.errors` / `forLocale(locale).errors` are
   * error clients bound to the instance.
   */
  readonly errors?: TErrors;
  /**
   * The default-locale catalog, for an app that does not split it: its type types every `t()`
   * call. Leave it out for an app whose namespaces are its catalog modules (`load: namespaces()`
   * from `@typedintl/core/namespace`): each `useTranslations(namespace)` is typed by the import
   * it is given, and its words load per locale.
   */
  readonly messages?: TCatalog;
  /** Non-default locales (and lazy namespaces). See {@link CatalogSource}. */
  readonly load?: TLoad;
  /** Locale tried before `defaultLocale` when a message is missing. */
  readonly fallbackLocale?: string | undefined;
  /**
   * Where `ready()` stores the chosen locale in the browser. Ignored outside the browser.
   *
   * @default "localStorage"
   */
  readonly persist?: PersistOption | undefined;
  /**
   * Called when `ready()` cannot load the initial locale (offline, failed chunk). The default
   * locale stays active, `ready()` still resolves and the next `ready()` call retries.
   *
   * @default `console.error` in development, silent in production
   */
  readonly onLoadError?: LoadErrorHandler | undefined;
  /** See `CreateIntlOptions.onMissing`. */
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
  /** See `CreateIntlOptions.missing`. */
  readonly missing?: MissingBehavior | undefined;
  /** See `CreateIntlOptions.strictParams`: checks params outside production. */
  readonly strictParams?: StrictParams | undefined;
  /** See `CreateIntlOptions.timeZone`: the IANA time zone of dates in messages. */
  readonly timeZone?: string | undefined;
}

/** Locale union resolved from `config`, inline `locales`, or `"en"` plus the `load` map keys. */
export type ResolvedLocale<
  TConfig,
  TLocales extends readonly string[],
  TDefault extends string,
  TLoad,
> = [LocaleOf<TConfig>] extends [never]
  ? [TLocales[number]] extends [never]
    ? ([TDefault] extends [never] ? "en" : TDefault) | LoadKeys<TLoad>
    : TLocales[number]
  : LocaleOf<TConfig>;

/** Default locale resolved like {@link ResolvedLocale}. */
export type ResolvedDefault<
  TConfig,
  TLocales extends readonly string[],
  TDefault extends string,
> = [LocaleOf<TConfig>] extends [never]
  ? [TDefault] extends [never]
    ? [TLocales[number]] extends [never]
      ? "en"
      : TLocales extends readonly [infer TFirst extends string, ...unknown[]]
        ? TFirst
        : TLocales[number]
    : TDefault
  : DefaultLocaleOf<TConfig>;

/** Syntax id resolved from the `syntax` option, else `config.syntax`, else `"simple"`. */
export type ResolvedSyntax<TConfig, TSyntax> = [TSyntax] extends [never]
  ? TConfig extends { readonly syntax: infer TName }
    ? SyntaxIdOf<TName>
    : "simple"
  : SyntaxIdOf<TSyntax>;

type SyntaxHint<TName> = TName extends "icu"
  ? 'pass syntax: icuSyntax from "@typedintl/core/syntax/icu"'
  : 'pass syntax: i18nextSyntax from "@typedintl/core/syntax/i18next"';

/**
 * `unknown` when the `syntax` option fits `config.syntax`; otherwise a required
 * `[typedintl] …` property naming the fix. Only `"simple"` is built in, so `"icu"` and
 * `"i18next"` configs must pass their adapter.
 */
export type SyntaxRequirement<TConfig, TSyntax> = TConfig extends {
  readonly syntax: infer TName extends "icu" | "i18next";
}
  ? [TSyntax] extends [never]
    ? { readonly [TKey in `[typedintl] config.syntax is "${TName}": ${SyntaxHint<TName>}`]: true }
    : SyntaxIdOf<TSyntax> extends TName
      ? unknown
      : {
          readonly [
            TKey in `[typedintl] config.syntax is "${TName}" but the syntax option is "${SyntaxIdOf<TSyntax>}"`
          ]: true;
        }
  : unknown;

/** Registry of an `errors` binding (`never` without one). */
export type RegistryOfBinding<TErrors> =
  TErrors extends ErrorBinding<infer TRegistry, ErrorNamespaces> ? TRegistry : never;

/**
 * Catalog namespace of an `errors` binding: its literal `namespace`, else `"errors"` (the runtime
 * default). Inferred structurally: `ErrorBinding<TRegistry>` is not assignable to
 * `ErrorBinding<ErrorRegistry>` (its `create` returns a registry-specific client).
 */
export type NamespaceOf<TErrors> = TErrors extends {
  readonly namespace?: infer TNamespace extends readonly (string | Namespace)[] | undefined;
}
  ? [Exclude<TNamespace, undefined>] extends [never]
    ? "errors"
    : Exclude<TNamespace, undefined>
  : TErrors extends {
        readonly namespace?: infer TNamespace extends Namespace | undefined;
      }
    ? [Exclude<TNamespace, undefined>] extends [never]
      ? "errors"
      : Exclude<TNamespace, undefined>
    : TErrors extends {
          readonly namespace?: infer TNamespace extends string | undefined;
        }
      ? string extends Exclude<TNamespace, undefined>
        ? "errors"
        : Exclude<TNamespace, undefined>
      : "errors";

/** `config.errors.namespace` when it is a literal, else `never`. */
type ConfigNamespace<TConfig> = TConfig extends {
  readonly errors?:
    | { readonly namespace?: infer TNamespace extends string | undefined }
    | undefined;
}
  ? string extends Exclude<TNamespace, undefined>
    ? never
    : Exclude<TNamespace, undefined>
  : never;

/**
 * `unknown` when `config.errors.namespace` is unset or equals the binding's namespace (so the CLI
 * and the runtime read the same catalog section); otherwise a required `[typedintl] …` property.
 */
export type ErrorsNamespaceRequirement<TConfig, TErrors> = [TErrors] extends [never]
  ? unknown
  : NamespaceOf<TErrors> extends Namespace | readonly unknown[]
    ? unknown
    : [ConfigNamespace<TConfig>] extends [never]
      ? unknown
      : ConfigNamespace<TConfig> extends NamespaceOf<TErrors>
        ? unknown
        : {
            readonly [
              TKey in `[typedintl] config.errors.namespace is "${ConfigNamespace<TConfig>}": pass bindErrors(registry, { namespace: "${ConfigNamespace<TConfig>}" })`
            ]: true;
          };

/**
 * `unknown` when there is no `errors` binding or the default catalog's errors section is
 * complete for its registry (the check of `errorMessages(registry)`); otherwise required
 * `[typedintl] …` properties naming each problem.
 */
export type ErrorsRequirement<TCatalog, TErrors, TSyntaxId extends string> = [TErrors] extends [
  never,
]
  ? unknown
  : NamespaceOf<TErrors> extends readonly unknown[]
    ? ErrorSectionsRequirement<TCatalog, TErrors, NamespaceOf<TErrors>, TSyntaxId>
    : NamespaceOf<TErrors> extends Namespace<infer TWords>
      ? CheckErrorCatalog<RegistryOfBinding<TErrors>, TWords, TSyntaxId>
      : NamespaceOf<TErrors> extends infer TName extends string
        ? [LookupPath<TCatalog, TName>] extends [never]
          ? { readonly [TKey in `[typedintl] messages has no "${TName}" section`]: true }
          : CheckErrorCatalog<RegistryOfBinding<TErrors>, LookupPath<TCatalog, TName>, TSyntaxId>
        : unknown;

/** Words of one error namespace: a namespace value's, or the catalog's section of that name (`never` when absent). */
type ErrorSection<TCatalog, TNamespace> =
  TNamespace extends Namespace<infer TWords>
    ? TWords
    : TNamespace extends string
      ? LookupPath<TCatalog, TNamespace>
      : never;

/** Plain objects (sections of words), not strings or other leaves. */
type IsSection<TValue> = TValue extends string ? false : TValue extends object ? true : false;

/**
 * `TFirst` with what only `TLater` has, key by key: a key both have is `TFirst`'s (sections are
 * merged the same way), as the client reads the first namespace that has a key.
 */
type FirstWins<TFirst, TLater> = unknown extends TFirst
  ? TLater
  : unknown extends TLater
    ? TFirst
    : {
        readonly [TKey in keyof TFirst | keyof TLater]: TKey extends keyof TFirst
          ? TKey extends keyof TLater
            ? IsSection<TFirst[TKey]> extends true
              ? IsSection<TLater[TKey]> extends true
                ? FirstWins<TFirst[TKey], TLater[TKey]>
                : TFirst[TKey]
              : TFirst[TKey]
            : TFirst[TKey]
          : TKey extends keyof TLater
            ? TLater[TKey]
            : never;
      };

/**
 * The words of several error namespaces as one section, each key from the first namespace that
 * has it (the namespaces the catalog lacks left out).
 */
type MergedSections<TCatalog, TNamespaces> = TNamespaces extends readonly [
  infer THead,
  ...infer TRest,
]
  ? FirstWins<
      [ErrorSection<TCatalog, THead>] extends [never] ? unknown : ErrorSection<TCatalog, THead>,
      MergedSections<TCatalog, TRest>
    >
  : unknown;

/** {@link ErrorsRequirement} for a binding that spreads its messages over several namespaces. */
type ErrorSectionsRequirement<TCatalog, TErrors, TNamespaces, TSyntaxId extends string> =
  // A list typed only as an array (not a tuple) cannot be read key by key: not checked.
  TNamespaces extends readonly [unknown, ...unknown[]]
    ? unknown extends MergedSections<TCatalog, TNamespaces>
      ? { readonly [TKey in `[typedintl] messages has none of the error namespaces`]: true }
      : CheckErrorCatalog<
          RegistryOfBinding<TErrors>,
          MergedSections<TCatalog, TNamespaces>,
          TSyntaxId
        >
    : unknown;

/** `{ errors: ErrorClient<TRegistry> }`, or `unknown` without a registry. */
export type ErrorsPart<TRegistry> = [TRegistry] extends [never]
  ? unknown
  : TRegistry extends ErrorRegistry
    ? {
        /** Error client bound to this instance (from the `errors` option). */
        readonly errors: ErrorClient<TRegistry>;
      }
    : unknown;

/**
 * What `defineI18n` returns from `"@typedintl/core"`; with an `errors` binding (`TRegistry`), also
 * `errors`, an error client bound to the instance.
 */
export type I18n<
  TCatalog,
  TLocale extends string,
  TDefault extends string,
  TSyntaxId extends string,
  TRegistry = never,
> = I18nBase<TCatalog, TLocale, TDefault, TSyntaxId, TRegistry> & ErrorsPart<TRegistry>;

/** Options for `i18n.preload`. */
export interface PreloadOptions<TCatalog> {
  /**
   * Namespaces (imports of their default-locale catalog modules) to load with the locale. Names
   * load lazy namespaces of a whole catalog, as `intl.loadNamespace(namespace, locale)` does.
   */
  readonly namespaces?: readonly (ScopePaths<TCatalog> | Namespace)[] | undefined;
}

/** The members of {@link I18n} that do not depend on an `errors` binding. */
export interface I18nBase<
  TCatalog,
  TLocale extends string,
  TDefault extends string,
  TSyntaxId extends string,
  TRegistry = never,
> {
  /** The intl instance (active locale, `t`, lazy loading, subscriptions). */
  readonly intl: IntlInstance<TCatalog, TLocale, TSyntaxId>;
  /** Supported locales; the default locale first unless configured otherwise. */
  readonly locales: readonly TLocale[];
  /** Default locale: the type source and last step of every fallback chain. */
  readonly defaultLocale: TDefault;
  /**
   * Type guard for supported locales (exact match).
   *
   * @param value - Any value, e.g. a route param or cookie.
   * @returns `true` when `value` is one of `locales`.
   */
  isLocale(this: void, value: unknown): value is TLocale;
  /**
   * An immutable instance fixed to `locale`, cached per locale: use it on servers and in emails
   * instead of creating an instance per request. Shares catalogs with `intl`, so lazily loaded
   * locales must be loaded first: use `await i18n.preload(locale)` (development warns when a
   * locale is pinned before its catalog loaded; until then it renders the default). Its `setLocale`
   * rejects. With an `errors` binding it also has `errors`, an error client in that locale (for
   * emails, or `createProblems(registry, { localize: i18n })`).
   *
   * @param locale - A supported locale.
   * @returns The cached instance for `locale`.
   * @throws When `locale` is not supported.
   */
  forLocale(
    this: void,
    locale: TLocale,
  ): IntlInstance<TCatalog, TLocale, TSyntaxId> & ErrorsPart<TRegistry>;
  /**
   * Load `locale`'s catalog (a no-op when it is bundled or already loaded), and, with the namespace
   * runtime (`namespaces()`), `namespaces` (each with its fallbacks), and resolve to `forLocale(locale)`.
   * Use it on servers and in jobs whenever locales are lazy, and in route loaders with namespaces
   * (`@typedintl/core/namespace`) so a page loads only the namespaces it renders.
   *
   * @param locale - A supported locale.
   * @param options - `namespaces`: namespaces (catalog module handles) to load as well (1 to 512 characters each, at
   *   most 4096).
   * @returns The cached instance for `locale`, with its catalog loaded.
   * @throws (rejects) When `locale` is not supported or its catalog fails to load.
   */
  preload(
    this: void,
    locale: TLocale,
    options?: PreloadOptions<TCatalog>,
  ): Promise<IntlInstance<TCatalog, TLocale, TSyntaxId> & ErrorsPart<TRegistry>>;
  /**
   * SPA bootstrap: picks the stored locale, else the best match for `navigator.languages`, else
   * the default; activates it (loading its catalog), and from then on persists every locale
   * change (with `persist.initial: false`, not the first one) and keeps `<html lang>` in sync. Resolves once the first locale is active, so the
   * default language never flashes. Resolves immediately outside the browser. Idempotent. When
   * the initial locale fails to load it reports through `onLoadError`, keeps the default locale
   * and still resolves; the next call retries.
   *
   * It ignores the locale the page was rendered or hydrated in, and switches to the stored or
   * browser one: an app whose URL names the locale (server rendering, path routing) does not
   * call it.
   *
   * @returns Resolves when the initial locale is active.
   * @throws TypeError (from `defineI18n`, at setup) for a `persist` cookie that is not valid.
   */
  ready(this: void): Promise<void>;
}

type AssertionFailure<TLocale extends string, TMissing extends string, TExtra extends string> = {
  readonly "[typedintl] locale does not match the default catalog": TLocale;
  readonly missingKeys: TMissing;
  readonly unknownKeys: TExtra;
};

/**
 * Dotted leaf keys of a locale catalog, as deep as `LeafPaths` types them: `Register["maxDepth"]`
 * segments (8 by default).
 */
type DottedLeaves<
  TValue,
  TPrefix extends string = "",
  TDepth extends 1[] = [],
> = TDepth["length"] extends MaxDepth
  ? TValue extends string | readonly unknown[]
    ? TPrefix
    : never
  : TValue extends string | readonly unknown[]
    ? TPrefix
    : {
        [TKey in keyof TValue & string]: DottedLeaves<
          TValue[TKey],
          TPrefix extends "" ? TKey : `${TPrefix}.${TKey}`,
          [...TDepth, 1]
        >;
      }[keyof TValue & string];

/** Leaves of `TAll` that are optional i18next plural forms (`a.item_one` next to `a.item_other`). */
type OptionalPluralLeaves<
  TLeaf extends string,
  TAll extends string = TLeaf,
> = TLeaf extends `${infer TBase}_${"zero" | "one" | "two" | "few" | "many"}`
  ? `${TBase}_other` extends TAll
    ? TLeaf
    : never
  : never;

type MissingLeaves<TDefault, TOther> =
  DottedLeaves<TDefault> extends infer TLeaves extends string
    ? Exclude<TLeaves, DottedLeaves<TOther> | OptionalPluralLeaves<TLeaves>>
    : never;

type LocaleProblems<TDefault, TOthers> = {
  [TLocale in keyof TOthers & string]: [TOthers[TLocale]] extends [LocaleShape<TDefault>]
    ? never
    : AssertionFailure<
        TLocale,
        MissingLeaves<TDefault, TOthers[TLocale]>,
        Exclude<DottedLeaves<TOthers[TLocale]>, DottedLeaves<TDefault>>
      >;
}[keyof TOthers & string];

/**
 * Parity of non-default locale catalogs with the default one: `true`, or an object naming each
 * failing locale with its missing and unknown keys. {@link AssertLocales} is the asserting form.
 */
export type LocaleParity<TDefault extends CatalogObject, TOthers> = [
  LocaleProblems<TDefault, TOthers>,
] extends [never]
  ? true
  : LocaleProblems<TDefault, TOthers>;

/**
 * Type-only parity check of non-default locale catalogs against the default one: compiles when
 * every catalog matches `LocaleShape<TDefault>`, else fails at the assertion with a report of
 * each failing locale's missing and unknown keys. Nothing is bundled.
 *
 * @example
 * ```ts
 * type _ = AssertLocales<typeof en, { de: typeof import("./locales/de") }>;
 * ```
 */
export type AssertLocales<
  TDefault extends CatalogObject,
  TOthers extends Record<string, unknown> &
    ([LocaleProblems<TDefault, TOthers>] extends [never]
      ? unknown
      : LocaleProblems<TDefault, TOthers>),
> = LocaleParity<TDefault, TOthers>;

/** Keeps the ICU params augmentation reachable from declaration output of `"@typedintl/core"`. */
export type IcuParams<TMessage extends string> = ParseICUParams<TMessage>;
