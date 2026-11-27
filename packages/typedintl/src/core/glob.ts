import { isFn, isObj, own } from "@typedintl/shared";
import type { GlobSource } from "./define-types.js";
import type { CatalogLoader } from "./types.js";

/** Options for {@link glob}. */
export interface GlobOptions {
  /**
   * `{locale}/{namespace}` pattern used to split module paths; only the part from the `{locale}`
   * segment on is matched, so it may keep the project-relative prefix of `config.catalogs`.
   *
   * @default config.catalogs when it is a pattern string, else "{locale}/{namespace}.*"
   */
  readonly pattern?: string | undefined;
  /** Namespaces to leave out of the base bundle. @default config.lazy */
  readonly lazy?: readonly string[] | undefined;
}

/**
 * Wrap a bundler glob of catalog modules so `defineI18n` can load locales and namespaces by
 * convention: the module path is split into `{locale}` and `{namespace}` by the config `catalogs`
 * pattern, namespaces in `config.lazy` load on `intl.loadNamespace(name)`, every other namespace
 * loads with its locale, and `index` modules (barrels) are skipped. A module's catalog is its
 * export named like the namespace, else its default export, else the module itself.
 * Default-locale modules that `messages` already holds are skipped; leave them out of the glob
 * too (`"!./locales/en/**"`) so the bundler does not report ineffective dynamic imports.
 *
 * @param modules - `import.meta.glob(...)` result (lazy or `{ eager: true }`).
 * @param options - Pattern and lazy namespaces overriding the config.
 * @returns A source for the `load` option of `defineI18n`.
 * @example
 * ```ts
 * defineI18n({
 *   config,
 *   messages: en,
 *   load: glob(import.meta.glob(["./locales/*\/*.ts", "!./locales/en/**"])),
 * });
 * ```
 */
export function glob(
  modules: Readonly<Record<string, unknown>>,
  options: GlobOptions = {},
): GlobSource {
  return { kind: "typedintl/glob", modules, pattern: options.pattern, lazy: options.lazy };
}

const DEFAULT_PATTERN = "{locale}/{namespace}.*";
/** Without a locale list, a path segment counts as a locale when it looks like a BCP 47 tag. */
const LOCALE_TAG = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/iu;
const SINGLE_FILE = /(?:^|\/)(?<locale>[^/]+)\.[^/.]+$/u;
const PATTERN_PART = /\{(locale|namespace)\}|\{([^{}]*)\}|\*|[.+?^$()|[\]\\]/gu;
const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/gu;

const escapeRegExp = (text: string): string => text.replaceAll(REGEXP_SPECIAL, String.raw`\$&`);

/** Regex for the tail of a module path, from the `{locale}` segment of `pattern` on. */
function patternToRegExp(pattern: string): RegExp | undefined {
  const start = pattern.indexOf("{locale}");
  if (start === -1) return undefined;
  const tail = pattern.slice(pattern.lastIndexOf("/", start) + 1);
  const source = tail.replaceAll(
    PATTERN_PART,
    (match: string, token: string | undefined, alternatives: string | undefined) => {
      if (token === "locale") return "(?<locale>[^/]+)";
      if (token === "namespace") return "(?<namespace>[^/.]+)";
      if (alternatives !== undefined) {
        return `(?:${alternatives
          .split(",")
          .map((alternative) => escapeRegExp(alternative))
          .join("|")})`;
      }
      return match === "*" ? "[^/]*" : `\\${match}`;
    },
  );
  return new RegExp(`(?:^|/)${source}$`, "u");
}

/** One catalog module: its locale, namespace (`""` for a whole-locale module) and getter. */
export interface GlobEntry {
  readonly locale: string;
  readonly namespace: string;
  readonly value: unknown;
}

/** Locale and namespace groups of `path`; the default pattern falls back to `{locale}.ext`. */
function matchPath(
  path: string,
  primary: RegExp | undefined,
  strict: boolean,
  isKnown: (locale: string) => boolean,
): Partial<Record<string, string>> | undefined {
  const groups = primary?.exec(path)?.groups;
  const locale = groups?.["locale"];
  if (strict || (locale !== undefined && isKnown(locale))) return groups;
  return SINGLE_FILE.exec(path)?.groups;
}

/** Split glob paths into entries; `knownLocales` filters (and disambiguates) when given. */
export function parseGlob(
  modules: Readonly<Record<string, unknown>>,
  pattern: string | undefined,
  knownLocales: readonly string[] | undefined,
): GlobEntry[] {
  const primary = patternToRegExp(pattern ?? DEFAULT_PATTERN);
  const isKnown = (locale: string): boolean =>
    knownLocales?.includes(locale) ?? LOCALE_TAG.test(locale);
  const entries: GlobEntry[] = [];
  for (const [path, value] of Object.entries(modules)) {
    const groups = matchPath(path, primary, pattern !== undefined, isKnown);
    const locale = groups?.["locale"];
    const namespace = groups?.["namespace"] ?? "";
    if (locale !== undefined && isKnown(locale) && namespace !== "index") {
      entries.push({ locale, namespace, value });
    }
  }
  return entries;
}

/** Plain-object copy of a catalog module (module namespace objects are not plain). */
export function toCatalog(raw: unknown, namespace = ""): Record<string, unknown> {
  if (!isObj(raw)) return {};
  const named = namespace.length > 0 ? own(raw, namespace) : undefined;
  if (isObj(named)) return { ...named };
  const fallback = own(raw, "default");
  return isObj(fallback) ? { ...fallback } : { ...raw };
}

const resolveEntry = (entry: GlobEntry): Promise<unknown> =>
  Promise.resolve(isFn(entry.value) ? entry.value() : entry.value);

/** Merge whole-locale and namespace modules into one catalog. */
function mergeEntries(
  entries: readonly GlobEntry[],
  modules: readonly unknown[],
): Record<string, unknown> {
  const catalog: Record<string, unknown> = {};
  for (const [index, entry] of entries.entries()) {
    const value = toCatalog(modules[index], entry.namespace);
    if (entry.namespace.length === 0) Object.assign(catalog, value);
    else catalog[entry.namespace] = value;
  }
  return catalog;
}

/** Catalogs, discovered locales and loader built from a `load` source. */
export interface ResolvedSource {
  /** Catalogs available synchronously (eager maps and eager globs). */
  readonly catalogs: Readonly<Record<string, Record<string, unknown>>>;
  /** Every locale the source provides. */
  readonly locales: readonly string[];
  readonly load: CatalogLoader | undefined;
}

const isGlobSource = (source: unknown): source is GlobSource =>
  isObj(source) && source["kind"] === "typedintl/glob";

/** How `defineI18n` resolves its `load` source. */
export interface SourceSetup {
  /** Config `catalogs` pattern. */
  readonly pattern: string | undefined;
  /** Declared locales. */
  readonly locales: readonly string[] | undefined;
  /** Config `lazy` namespaces. */
  readonly lazy: readonly string[];
  /** The statically imported default-locale catalog (`messages`). */
  readonly bundled?: { readonly locale: string; readonly catalog: object } | undefined;
}

/**
 * `true` for a glob entry the bundled default-locale catalog already holds (a whole-locale module
 * or a namespace present in `messages`): loading it again would only duplicate it. Default-locale
 * namespaces kept out of `messages` (lazy ones) still load from the glob.
 */
function isBundled(entry: GlobEntry, bundled: SourceSetup["bundled"]): boolean {
  if (bundled === undefined || entry.locale !== bundled.locale) return false;
  return entry.namespace.length === 0 || Object.hasOwn(bundled.catalog, entry.namespace);
}

/** Resolve a glob source against the config pattern, known locales and lazy namespaces. */
function resolveGlob(source: GlobSource, setup: SourceSetup): ResolvedSource {
  const entries = parseGlob(source.modules, source.pattern ?? setup.pattern, setup.locales).filter(
    (entry) => !isBundled(entry, setup.bundled),
  );
  const lazy = source.lazy ?? setup.lazy;
  const baseOf = (locale: string): GlobEntry[] =>
    entries.filter((entry) => entry.locale === locale && !lazy.includes(entry.namespace));
  const locales = [...new Set(entries.map((entry) => entry.locale))];
  const catalogs: Record<string, Record<string, unknown>> = {};
  for (const locale of locales) {
    const base = baseOf(locale);
    if (base.every((entry) => !isFn(entry.value))) {
      catalogs[locale] = mergeEntries(
        base,
        base.map((entry) => entry.value),
      );
    }
  }
  const load: CatalogLoader = async (locale, namespace) => {
    if (namespace === undefined) {
      const base = baseOf(locale);
      return mergeEntries(base, await Promise.all(base.map((entry) => resolveEntry(entry))));
    }
    const entry = entries.find((item) => item.locale === locale && item.namespace === namespace);
    return entry === undefined ? {} : toCatalog(await resolveEntry(entry), namespace);
  };
  return { catalogs, locales, load };
}

/** Resolve a locale map: catalogs are eager, functions are whole-locale dynamic imports. */
function resolveMap(source: Readonly<Record<string, unknown>>): ResolvedSource {
  const catalogs: Record<string, Record<string, unknown>> = {};
  const loaders = new Map<string, () => unknown>();
  for (const [locale, value] of Object.entries(source)) {
    if (isFn(value)) loaders.set(locale, value);
    else catalogs[locale] = toCatalog(value);
  }
  const load: CatalogLoader | undefined =
    loaders.size === 0
      ? undefined
      : async (locale, namespace) => {
          const loader = loaders.get(locale);
          return loader === undefined || namespace !== undefined ? {} : toCatalog(await loader());
        };
  return { catalogs, locales: Object.keys(source), load };
}

/** Normalize the `load` option of `defineI18n`. */
export function resolveSource(source: unknown, setup: SourceSetup): ResolvedSource {
  if (isFn(source)) {
    const load: CatalogLoader = async (locale, namespace) => {
      const value: unknown = await source(locale, namespace);
      return isObj(value) ? value : {};
    };
    return { catalogs: {}, locales: [], load };
  }
  if (isGlobSource(source)) return resolveGlob(source, setup);
  return isObj(source) ? resolveMap(source) : { catalogs: {}, locales: [], load: undefined };
}
