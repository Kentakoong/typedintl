import { isFn, isObj } from "@typedintl/shared";
import type {
  CatalogSource,
  NamespacesSource,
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
  SyntaxName,
  SyntaxRequirement,
} from "./define-types.js";
import { ERROR_BINDING } from "./error-binding.js";
import { type ResolvedSource, resolveSource } from "./glob.js";
import { createIntlWith } from "./intl.js";
import { createReady } from "./persist.js";
import { simpleSyntax } from "./syntax.js";
import type { CatalogLoader, CatalogObject, IntlInstance, SyntaxAdapter } from "./types.js";

/** Deno's global, read with `typeof` only: Deno runs as production (its `process.env` throws without `--allow-env`). */
declare const Deno: unknown;
/** `true` on the Vite plugin's dev server, whose browser code has no `process`; read with `typeof` only. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/** The catalog type of an app without `messages`: no string keys, namespaces typed by import. */
// oxlint-disable-next-line typescript/no-generated-empty-object-type -- No keys on purpose: string scopes are not typed
type NoCatalog = Record<never, never>;

/** Instances whose `preload` without namespaces was reported (development). */
const warnedEmptyPreload = new WeakSet<object>();

/** `intl.preloadLocale`; the namespace runtime's also takes the namespaces to load with the locale. */
type PreloadLocale = (locale: string, namespaces?: readonly unknown[]) => Promise<void>;

type ErasedIntl = IntlInstance<object, string, string>;

/**
 * The one type assertion of `defineI18n`. The instance is built from runtime values (locales from
 * the config, a glob or a `load` map), so its catalog, locale and syntax generics are re-attached
 * from the option types here. The value is never transformed.
 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-parameters -- see JSDoc above: generics re-attached at the defineI18n boundary
const retype = <TTarget>(value: unknown): TTarget => value as TTarget;

/** Same well-known symbol as `core/intl.ts`: returns the instance's sibling pinned to a locale. */
const PIN_LOCALE = Symbol.for("typedintl.pinLocale");
/**
 * Well-known symbol holding the `createIntl` options of a `defineI18n` result, so framework
 * providers (`createNextIntl(i18n)`) can build their own instances from the same setup.
 */
const I18N_SETUP = Symbol.for("typedintl.i18nSetup");

/**
 * The syntax adapter: the `syntax` option, else `defaultSyntax` (the built-in simple syntax, or the
 * ICU entries' adapter); in development, a `config.syntax` the adapter does not implement throws.
 */
function resolveSyntax(
  syntax: "simple" | SyntaxAdapter | undefined,
  configured: SyntaxName | undefined,
  defaultSyntax: SyntaxAdapter,
): SyntaxAdapter {
  const adapter = typeof syntax === "object" ? syntax : defaultSyntax;
  // The dev check comes first and inline so production bundles fold it and drop the message.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production" &&
    configured !== undefined &&
    configured !== adapter.id
  ) {
    throw new Error(
      `[typedintl] config.syntax is "${configured}" but defineI18n uses the "${adapter.id}" syntax: ${
        configured === "simple"
          ? `set config.syntax to "${adapter.id}", or use defineI18n from "@typedintl/core" without a syntax option`
          : 'pass syntax: icuSyntax ("@typedintl/core/syntax/icu") or i18nextSyntax ("@typedintl/core/syntax/i18next")'
      }`,
    );
  }
  return adapter;
}

/** The names of `config.errors.namespace`, joined; `undefined` when not set. */
const namespaceNames = (namespace: string | readonly string[] | undefined): string | undefined =>
  namespace === undefined ? undefined : [namespace].flat().join(", ");

/** Throw when no `config.errors` entry names the namespaces `bindErrors` reads (`boundName`). */
function namespaceMismatch(
  entries: readonly { readonly namespace?: string | readonly string[] | undefined }[],
  boundName: string,
): void {
  const configured = entries.map((entry) => namespaceNames(entry.namespace));
  if (configured.some((name) => name === undefined) || configured.includes(boundName)) return;
  const first = entries[0]?.namespace;
  const hint = Array.isArray(first) ? JSON.stringify(first) : `"${String(first)}"`;
  throw new Error(
    `[typedintl] config.errors.namespace is ${configured.map((name) => `"${String(name)}"`).join(" or ")} but bindErrors reads "${boundName}": ` +
      `pass bindErrors(registry, { namespace: ${hint} })`,
  );
}

/**
 * The `errors` binding, after checking in development that it reads the catalog section named by
 * `config.errors.namespace` (the one the CLI checks).
 */
function checkErrorsNamespace(
  errors: ErrorBindingLike | undefined,
  config: I18nConfig | undefined,
): ErrorBindingLike | undefined {
  // Inline, with the reads inside, so production bundles drop the check.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  ) {
    const settings = config?.errors;
    const bound = errors?.namespace ?? "errors";
    const boundNames: readonly unknown[] = Array.isArray(bound) ? bound : [bound];
    // Namespace values are checked by their types; only a binding read by names is compared here.
    if (
      errors !== undefined &&
      settings !== undefined &&
      boundNames.every((name) => typeof name === "string")
    ) {
      const entries: readonly { readonly namespace?: string | readonly string[] | undefined }[] =
        Array.isArray(settings) ? settings : [settings];
      namespaceMismatch(entries, boundNames.join(", "));
    }
  }
  return errors;
}

/**
 * An immutable copy of `view` (non-enumerable hooks kept) whose `setLocale` rejects, with an
 * `errors` client in its locale when there is an `errors` binding.
 */
function freezeView(
  view: object,
  locale: string,
  errors: ErrorBindingLike | undefined,
): ErasedIntl {
  const setLocale = (): Promise<void> =>
    Promise.reject(
      new Error(`[typedintl] forLocale("${locale}") is immutable; use i18n.intl.setLocale()`),
    );
  const descriptors: PropertyDescriptorMap = {
    ...Object.getOwnPropertyDescriptors(view),
    setLocale: { value: setLocale },
  };
  if (errors !== undefined) {
    descriptors["errors"] = { value: errors.create(retype<ErasedIntl>(view)), enumerable: true };
  }
  return Object.freeze(retype<ErasedIntl>(Object.defineProperties({}, descriptors)));
}

interface Setup {
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly catalogs: Record<string, object | undefined>;
  readonly load: CatalogLoader | undefined;
  readonly create: ResolvedSource["create"];
}

/** `load`, recording each locale whose base catalog it has loaded into `loaded`. */
const recordLoads =
  (load: CatalogLoader, loaded: Set<string>): CatalogLoader =>
  async (locale, namespace) => {
    const catalog = await load(locale, namespace);
    if (namespace === undefined) loaded.add(locale);
    return catalog;
  };

/** Warn in development about `load` locales that `config.locales` leaves out (they are ignored). */
function warnUndeclared(
  loadLocales: readonly string[],
  declared: readonly string[] | undefined,
): void {
  // Inline, with the filter inside, so production bundles drop it all.
  if (
    typeof process === "object" &&
    typeof Deno !== "object" &&
    process.env.NODE_ENV !== "production"
  ) {
    const undeclared = loadLocales.filter((locale) => declared?.includes(locale) === false);
    if (undeclared.length > 0) {
      console.warn(
        `[typedintl] load has "${undeclared.join('", "')}" but config.locales does not: ` +
          "add it to locales or remove it from load (it is ignored)",
      );
    }
  }
}

const LAZY_MESSAGES: unique symbol = Symbol.for("typedintl.lazyMessages");

/**
 * The `messages` of a `defineI18n` whose default locale loads like every other locale: it types
 * `t()` with `TCatalog` but bundles nothing, so the default locale's catalog comes from `load`
 * (`await i18n.preload(defaultLocale)` on servers; route loaders or `ready()` in the browser).
 * Until it loads, `t()` follows the `missing` option. Use it when every locale is lazy, so the
 * default locale's catalog stays out of the entry chunk.
 * @returns A placeholder typed as `TCatalog`.
 * @example
 * ```ts
 * import type en from "./locales/en";
 * defineI18n({ messages: lazyMessages<typeof en>(), load: glob(import.meta.glob("./locales/*\/*.ts")) });
 * ```
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- The catalog type is the whole point: it types `t()` with no value behind it
export function lazyMessages<TCatalog extends CatalogObject>(): TCatalog {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A sentinel stands in for the catalog until `load` supplies it
  return Object.freeze({ [LAZY_MESSAGES]: true }) as unknown as TCatalog;
}

const isLazyMessages = (messages: object): boolean => Object.hasOwn(messages, LAZY_MESSAGES);

/** The options `resolveSetup` reads. */
interface SetupOptions {
  readonly config?: I18nConfig | undefined;
  readonly locales?: readonly string[] | undefined;
  readonly defaultLocale?: string | undefined;
  readonly messages?: CatalogObject | undefined;
  readonly load?: unknown;
}

const isNamespacesSource = (load: unknown): load is NamespacesSource =>
  isObj(load) && load["kind"] === "typedintl/namespaces" && isFn(load["resolve"]);

/** Resolve locales, default and catalogs from `config`, inline options and the `load` source. */
function resolveSetup(options: SetupOptions): Setup {
  const { config } = options;
  const declared = config?.locales ?? options.locales;
  const defaultLocale = config?.defaultLocale ?? options.defaultLocale ?? declared?.[0] ?? "en";
  if (isNamespacesSource(options.load)) {
    // Namespaces are catalog modules: each loads its words per locale through its import.
    const locales = declared ?? [defaultLocale];
    const source = options.load.resolve(locales, defaultLocale);
    return {
      locales,
      defaultLocale,
      catalogs: source.catalogs,
      load: source.load,
      create: source.create,
    };
  }
  return resolveMessagesSetup(options, declared, defaultLocale);
}

/** The setup for a `messages` and/or `load` source, as opposed to namespace modules. */
function resolveMessagesSetup(
  options: SetupOptions,
  declared: readonly string[] | undefined,
  defaultLocale: string,
): Setup {
  const messages = options.messages ?? lazyMessages<CatalogObject>();
  const lazyDefault = isLazyMessages(messages);
  const source = resolveSource(options.load, {
    catalogs: options.config?.catalogs,
    locales: declared,
    lazy: options.config?.lazy ?? [],
    bundled: lazyDefault ? undefined : { locale: defaultLocale, catalog: messages },
  });
  warnUndeclared(source.locales, declared);
  const locales = declared ?? [...new Set([defaultLocale, ...source.locales])];
  const catalogs: Record<string, object | undefined> = {};
  for (const locale of locales) catalogs[locale] = source.catalogs[locale];
  if (!lazyDefault) catalogs[defaultLocale] = messages;
  return { locales, defaultLocale, catalogs, load: source.load, create: source.create };
}

/** What {@link createPinning} needs from `defineI18n`. */
interface PinningDeps {
  readonly intl: ErasedIntl;
  readonly isLocale: (value: unknown) => value is string;
  /** Locales whose base catalog is in memory. */
  readonly loaded: ReadonlySet<string>;
  readonly defaultLocale: string;
  readonly binding: ErrorBindingLike | undefined;
}

/** `forLocale` (cached, frozen views) and `preload` (load, then `forLocale`). */
function createPinning({ intl, isLocale, loaded, defaultLocale, binding }: PinningDeps): {
  readonly forLocale: (locale: string) => ErasedIntl;
  readonly preload: (
    locale: string,
    options?: { readonly namespaces?: readonly unknown[] | undefined },
  ) => Promise<ErasedIntl>;
} {
  const pinned = new Map<string, ErasedIntl>();
  const forLocale = (locale: string): ErasedIntl => {
    let view = pinned.get(locale);
    if (view === undefined) {
      const pin: unknown = Reflect.get(intl, PIN_LOCALE);
      const raw: unknown = isLocale(locale) && isFn(pin) ? pin(locale) : undefined;
      if (typeof raw !== "object" || raw === null) {
        throw new Error(`[typedintl] Unknown locale "${locale}"`);
      }
      if (
        typeof process === "object" &&
        typeof Deno !== "object" &&
        process.env.NODE_ENV !== "production" &&
        !loaded.has(locale)
      ) {
        console.warn(
          `[typedintl] forLocale("${locale}") before its catalog loaded falls back to ` +
            `"${defaultLocale}": use await i18n.preload("${locale}") first`,
        );
      }
      view = freezeView(raw, locale, binding);
      pinned.set(locale, view);
    }
    return view;
  };
  const preload: ReturnType<typeof createPinning>["preload"] = async (locale, options) => {
    // Inline so production bundles drop the message. Under `namespaces()` (its hooks on `intl`).
    if (
      typeof process === "object" &&
      typeof Deno !== "object" &&
      process.env.NODE_ENV !== "production" &&
      options?.namespaces === undefined &&
      Symbol.for("typedintl.ensure") in intl &&
      !warnedEmptyPreload.has(intl)
    ) {
      warnedEmptyPreload.add(intl);
      console.warn(`[typedintl] i18n.preload("${locale}") names no namespaces: it loads none`);
    }
    // The namespace runtime (`namespaces()`) loads `namespaces` with the locale.
    const preloadLocale: PreloadLocale = intl.preloadLocale;
    await preloadLocale(locale, options?.namespaces);
    return forLocale(locale);
  };
  return { forLocale, preload };
}

/**
 * Create the app's i18n object from the default-locale catalog and a config: the intl instance,
 * `locales`, `isLocale`, `forLocale` (servers) and `ready()` (SPA bootstrap). Keys and params are
 * typed from `messages` and locales from the config, so no `Register` augmentation is needed.
 * Uses the built-in simple syntax (`{name}`) unless `syntax` passes an adapter, so the ICU parser
 * is only bundled on opt-in (`syntax: icuSyntax`); `defineI18n` from `@typedintl/core/syntax/icu`
 * defaults to `icuSyntax` and leaves the simple syntax out. `errors: bindErrors(registry)` adds a
 * bound error client. `@typedintl/core/providers/react` exports the same function with bound hooks.
 *
 * @param options - Config (or inline locales), `messages`, `load`, `syntax`, `errors`, `persist`,
 * `onMissing`.
 * @returns The i18n object.
 * @example
 * ```ts
 * import config from "../typedintl.config.ts";
 * import * as en from "./locales/en/index.ts";
 * import * as de from "./locales/de/index.ts";
 * import { icuSyntax } from "@typedintl/core/syntax/icu"; // config.syntax: "icu"
 * export const i18n = defineI18n({ config, messages: en, load: { de }, syntax: icuSyntax });
 * export type Locale = LocaleOf<typeof i18n>;
 * ```
 */
export function defineI18n<
  const TCatalog extends CatalogObject = NoCatalog,
  const TConfig extends I18nConfig | undefined = undefined,
  const TLocales extends readonly string[] = never,
  const TDefault extends string = never,
  const TLoad extends CatalogSource<TCatalog> = CatalogSource<TCatalog>,
  const TSyntax extends "simple" | SyntaxAdapter = never,
  const TErrors extends ErrorBindingLike = never,
>(
  options: DefineI18nOptions<TCatalog, TConfig, TLocales, TDefault, TLoad, TSyntax, TErrors> &
    SyntaxRequirement<TConfig, TSyntax> &
    ErrorsNamespaceRequirement<TConfig, TErrors> &
    ErrorsRequirement<TCatalog, TErrors, ResolvedSyntax<TConfig, TSyntax>>,
): I18n<
  TCatalog,
  ResolvedLocale<TConfig, TLocales, TDefault, TLoad>,
  ResolvedDefault<TConfig, TLocales, TDefault>,
  ResolvedSyntax<TConfig, TSyntax>,
  RegistryOfBinding<TErrors>
> {
  return defineI18nWith<TCatalog, TConfig, TLocales, TDefault, TLoad, TSyntax, TErrors>(
    options,
    simpleSyntax,
  );
}

/**
 * `defineI18n` with `defaultSyntax` for an omitted `syntax` option (see `createIntlWith`). The
 * syntax requirement is checked by each public `defineI18n` (the ICU entries reject a `"simple"`
 * config too), not here.
 *
 * @internal
 */
export function defineI18nWith<
  const TCatalog extends CatalogObject = NoCatalog,
  const TConfig extends I18nConfig | undefined = undefined,
  const TLocales extends readonly string[] = never,
  const TDefault extends string = never,
  const TLoad extends CatalogSource<TCatalog> = CatalogSource<TCatalog>,
  const TSyntax extends "simple" | SyntaxAdapter = never,
  const TErrors extends ErrorBindingLike = never,
>(
  options: DefineI18nOptions<TCatalog, TConfig, TLocales, TDefault, TLoad, TSyntax, TErrors> &
    ErrorsNamespaceRequirement<TConfig, TErrors> &
    ErrorsRequirement<TCatalog, TErrors, ResolvedSyntax<TConfig, TSyntax>>,
  defaultSyntax: SyntaxAdapter,
): I18n<
  TCatalog,
  ResolvedLocale<TConfig, TLocales, TDefault, TLoad>,
  ResolvedDefault<TConfig, TLocales, TDefault>,
  ResolvedSyntax<TConfig, TSyntax>,
  RegistryOfBinding<TErrors>
> {
  const setup = resolveSetup(options);
  const binding = checkErrorsNamespace(options.errors, options.config);
  const { locales, defaultLocale } = setup;
  const loaded = new Set(locales.filter((locale) => setup.catalogs[locale] !== undefined));
  const intlOptions = {
    defaultLocale,
    locales: setup.catalogs,
    syntax: resolveSyntax(options.syntax, options.config?.syntax, defaultSyntax),
    load: setup.load && recordLoads(setup.load, loaded),
    fallbackLocale: options.fallbackLocale,
    onMissing: options.onMissing,
    missing: options.missing,
    timeZone: options.timeZone,
  };
  // Only outside production, so production builds carry no trace of the option (the guard of
  // `createEngine`, core/intl.ts).
  if (
    ((typeof process === "object" && typeof Deno !== "object") ||
      typeof __TYPEDINTL_DEV__ === "boolean") &&
    process.env.NODE_ENV !== "production"
  ) {
    Object.assign(intlOptions, { strictParams: options.strictParams });
  }
  // `ready()` sets `switching`, so it is told of each switch asked for while it starts.
  const switches: { switching?: (locale: string) => void } = {};
  const intl: ErasedIntl = (setup.create ?? createIntlWith)(
    intlOptions,
    intlOptions.syntax,
    switches,
  );
  const isLocale = (value: unknown): value is string =>
    typeof value === "string" && locales.includes(value);
  const { forLocale, preload } = createPinning({ intl, isLocale, loaded, defaultLocale, binding });
  const ready = createReady(
    {
      locales,
      defaultLocale,
      getLocale: intl.getLocale,
      setLocale: (locale) => intl.setLocale(locale),
      subscribe: intl.subscribe,
      switches,
    },
    options.persist,
    options.onLoadError,
  );
  const errors = binding?.create(intl);
  const base = {
    intl,
    locales,
    defaultLocale,
    isLocale,
    forLocale,
    preload,
    ready,
    [I18N_SETUP]: intlOptions,
    [ERROR_BINDING]: binding,
  };
  return retype(errors === undefined ? base : { ...base, errors });
}
