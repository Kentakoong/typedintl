import { isFn, isObj, isSafeKey, mergeObj, own } from "@typedintl/shared";
import type { CatalogMount, GlobSource } from "./define-types.js";
import { trustedCatalogs } from "./trust.js";
import type { CatalogLoader, CreateIntlOptions, IntlInstance, SyntaxAdapter } from "./types.js";

/**
 * A catalog path pattern: `{locale}/{namespace}` (locale first, one namespace segment) or
 * `{namespace}/{locale}` (namespace first: the namespace is the folder path, `pages/auth/en.ts` →
 * `pages.auth`). The object form puts every namespace it matches under `mount`, e.g. a shared
 * package's catalogs under `components.ui`.
 */
export type CatalogPattern = string | CatalogMount;

/** Options for {@link glob}. */
export interface GlobOptions {
  /**
   * Pattern(s) used to split module paths into locale and namespace. Only the tail of a pattern is
   * matched (from the `{locale}` segment, or from the folder before `{namespace}` when it comes
   * first), so it may keep the project-relative prefix of `config.catalogs`. When several match,
   * the one with the longest folder before `{namespace}` wins.
   *
   * @default config.catalogs when it is a pattern, else "{locale}/{namespace}.*"
   */
  readonly pattern?: string | readonly CatalogPattern[] | undefined;
  /** Namespaces to leave out of the base bundle. @default config.lazy */
  readonly lazy?: readonly string[] | undefined;
}

/**
 * Wrap a bundler glob of catalog modules so `defineI18n` can load locales and namespaces by
 * convention: the module path is split into `{locale}` and `{namespace}` by the config `catalogs`
 * pattern, namespaces in `config.lazy` load on `intl.loadNamespace(name)`, every other namespace
 * loads with its locale, and `index` modules of a locale-first layout (barrels) are skipped. A module's catalog is its
 * export named like the namespace, else its default export, else the module itself.
 * Default-locale modules that `messages` already holds are skipped; leave them out of the glob
 * too (`"!./locales/en/**"`) so the bundler does not report ineffective dynamic imports.
 * A `catalogs` entry's `namespaces` is not read here: every module the glob matched loads (narrow
 * the glob itself, or use the Vite plugin's `virtual:typedintl/catalogs`, which applies it).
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
  return {
    kind: "typedintl/glob",
    modules,
    pattern: options.pattern,
    lazy: options.lazy,
    // Carried by the source, so `defineI18n` without `glob()` bundles none of the path matching.
    resolve: resolveGlob,
  };
}

const DEFAULT_PATTERN = "{locale}/{namespace}.*";
/** Without a locale list, a path segment counts as a locale when it looks like a BCP 47 tag. */
const LOCALE_TAG = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/iu;
const SINGLE_FILE = /(?:^|\/)(?<locale>[^/]+)\.[^/.]+$/u;
const PATTERN_PART = /\{(locale|namespace)\}|\{([^{}]*)\}|\*|[.+?^$()|[\]\\]/gu;
const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/gu;
const LEADING_RELATIVE = /^(?:\.{1,2}\/)+/u;

const escapeRegExp = (text: string): string => text.replaceAll(REGEXP_SPECIAL, String.raw`\$&`);

/** Regex source for pattern text: tokens become groups, brace alternatives and `*` stay globs. */
const toSource = (text: string, namespace: string): string =>
  text.replaceAll(
    PATTERN_PART,
    (match: string, token: string | undefined, alternatives: string | undefined) => {
      if (token !== undefined) return token === "locale" ? "(?<locale>[^/]+)" : namespace;
      if (alternatives !== undefined) {
        return `(?:${alternatives
          .split(",")
          .map((alternative) => escapeRegExp(alternative))
          .join("|")})`;
      }
      return match === "*" ? "[^/]*" : `\\${match}`;
    },
  );

/**
 * A pattern compiled for matching module paths, with its mount prefix (`""` for none) and whether
 * its namespace comes first (a folder path, where `index` is a namespace like any other).
 */
type CompiledPattern = readonly [regex: RegExp, mount: string, namespaceFirst: boolean];

/**
 * Regex for a module path (leading `./` and `../` removed). A module path is relative to the
 * importer and a pattern to the project, so the folders before the first token are matched as a
 * suffix, each optional from the left, in group `folders`: the pattern that shows the most of
 * them wins. Locale first: one namespace segment. Namespace first: the namespace spans folders
 * and the last folder before it is required.
 */
function compilePattern(entry: CatalogPattern): CompiledPattern | undefined {
  const { pattern, mount = "" } = typeof entry === "string" ? { pattern: entry } : entry;
  const localeAt = pattern.indexOf("{locale}");
  if (localeAt === -1) return undefined;
  const namespaceAt = pattern.indexOf("{namespace}");
  const namespaceFirst = namespaceAt !== -1 && namespaceAt < localeAt;
  const start = pattern.lastIndexOf("/", namespaceFirst ? namespaceAt : localeAt) + 1;
  const folders = pattern
    .slice(0, start)
    .split("/")
    .filter((folder) => folder.length > 0 && folder !== "." && folder !== "..")
    .map((folder) => `${toSource(folder, "[^/]+")}/`);
  const required = namespaceFirst ? (folders.pop() ?? "") : "";
  const optional = folders.reduce((inner, folder) => `(?:${inner}${folder})?`, "");
  const tail = toSource(
    pattern.slice(start),
    namespaceFirst ? "(?<namespace>.+)" : "(?<namespace>[^/.]+)",
  );
  return [
    new RegExp(`(?:^|/)(?<folders>${optional}${required})${tail}$`, "u"),
    mount,
    namespaceFirst,
  ];
}

/** One catalog module: its locale, namespace (`""` for a whole-locale module) and getter. */
export interface GlobEntry {
  readonly locale: string;
  readonly namespace: string;
  readonly value: unknown;
}

const mounted = (mount: string, name: string): string =>
  mount && name ? `${mount}.${name}` : mount || name;

/** A matched module path: its locale and namespace, and whether it is an `index` barrel. */
interface PathMatch {
  readonly locale: string;
  readonly namespace: string;
  /** `locales/en/index.ts` of a locale-first pattern: a barrel, never a namespace. */
  readonly barrel: boolean;
}

/**
 * Locale and dotted namespace of a module path: the matching pattern that shows the most of its
 * folders wins (the first on a tie). Without a configured pattern, `{locale}.ext` matches too.
 */
function matchPath(
  path: string,
  patterns: readonly CompiledPattern[],
  single: boolean,
  isKnown: (locale: string | undefined) => locale is string,
): PathMatch | undefined {
  const relative = path.replace(LEADING_RELATIVE, "");
  let best: PathMatch | undefined;
  let shown = -1;
  for (const [regex, mount, namespaceFirst] of patterns) {
    const groups = regex.exec(relative)?.groups;
    if (groups === undefined) continue;
    const { locale, folders = "", namespace = "" } = groups;
    if (folders.length > shown && isKnown(locale)) {
      best = {
        locale,
        namespace: mounted(mount, namespace.replaceAll("/", ".")),
        barrel: !namespaceFirst && namespace === "index",
      };
      shown = folders.length;
    }
  }
  const locale = single ? SINGLE_FILE.exec(path)?.groups?.["locale"] : undefined;
  return best ?? (isKnown(locale) ? { locale, namespace: "", barrel: false } : undefined);
}

/** Split glob paths into entries; `knownLocales` filters (and disambiguates) when given. */
export function parseGlob(
  modules: Readonly<Record<string, unknown>>,
  pattern: string | readonly CatalogPattern[] | undefined,
  knownLocales: readonly string[] | undefined,
): GlobEntry[] {
  const patterns = (typeof pattern === "string" ? [pattern] : (pattern ?? [DEFAULT_PATTERN]))
    .map((entry) => compilePattern(entry))
    .filter((compiled) => compiled !== undefined);
  const isKnown = (locale: string | undefined): locale is string =>
    locale !== undefined && (knownLocales?.includes(locale) ?? LOCALE_TAG.test(locale));
  const entries: GlobEntry[] = [];
  for (const [path, value] of Object.entries(modules)) {
    const match = matchPath(path, patterns, pattern === undefined, isKnown);
    if (match === undefined) continue;
    const { locale, namespace, barrel } = match;
    if (!barrel) entries.push({ locale, namespace, value });
  }
  return entries;
}

/**
 * The catalog of a module: its export named like the namespace, else its default export (both by
 * reference, so a build-verified `trustedCatalog` keeps its mark; nothing mutates them), else a
 * plain-object copy of the module itself (module namespace objects are not plain).
 */
export function toCatalog(raw: unknown, namespace = ""): Record<string, unknown> {
  if (!isObj(raw)) return {};
  const named = namespace.length > 0 ? own(raw, namespace) : undefined;
  if (isObj(named)) return named;
  const fallback = own(raw, "default");
  return isObj(fallback) ? fallback : { ...raw };
}

export const resolveEntry = (entry: GlobEntry): Promise<unknown> =>
  Promise.resolve(isFn(entry.value) ? entry.value() : entry.value);

/**
 * Merge whole-locale and namespace modules into one catalog; dotted namespaces nest. Each module
 * is put at its path, copying only the objects on the way, so modules are never mutated. When
 * every module is build-verified (`trustedCatalog`), they are mounted by reference and the result
 * (built under safe path segments only) is marked too, so loading it skips the key scan; one
 * unverified module keeps the scan for the whole result.
 */
export function mergeEntries(
  entries: readonly GlobEntry[],
  modules: readonly unknown[],
): Record<string, unknown> {
  const catalog: Record<string, unknown> = {};
  let trusted = true;
  for (const [index, { namespace }] of entries.entries()) {
    const path = namespace.length > 0 ? namespace.split(".") : [];
    if (!path.every((segment) => isSafeKey(segment))) continue;
    const leaf = path.pop();
    let node = catalog;
    for (const segment of path) {
      const child = own(node, segment);
      node = node[segment] = isObj(child) ? { ...child } : {};
    }
    const value = toCatalog(modules[index], leaf);
    trusted &&= trustedCatalogs.has(value);
    if (leaf === undefined) Object.assign(node, value);
    else {
      const existing = own(node, leaf);
      node[leaf] = isObj(existing) ? mergeObj(existing, value) : value;
    }
  }
  if (trusted && entries.length > 0) trustedCatalogs.add(catalog);
  return catalog;
}

/**
 * The catalog of one locale from an eager bundler glob of namespace modules, e.g. in a module
 * that a locale map loads, so each locale is one chunk however many files it spans:
 *
 * @param modules - `import.meta.glob(..., { eager: true })` result.
 * @param options - Pattern(s) splitting paths into locale and namespace, and the locale to keep.
 * @returns The merged catalog; dotted namespaces nest (`pages/auth/th.ts` → `pages.auth`).
 * @example
 * ```ts
 * // locales/th.catalog.ts, loaded by `load: { th: () => import("./locales/th.catalog") }`
 * export default catalogFromGlob(import.meta.glob("./**\/th.ts", { eager: true }), {
 *   pattern: "{namespace}/{locale}.ts",
 *   locale: "th",
 * });
 * ```
 */
export function catalogFromGlob(
  modules: Readonly<Record<string, unknown>>,
  options: {
    readonly pattern?: string | readonly CatalogPattern[] | undefined;
    readonly locale?: string | undefined;
  } = {},
): Record<string, unknown> {
  const { locale } = options;
  const entries = parseGlob(modules, options.pattern, locale === undefined ? undefined : [locale]);
  return mergeEntries(
    entries,
    entries.map((entry) => entry.value),
  );
}

/** Catalogs, discovered locales and loader built from a `load` source. */
export interface ResolvedSource {
  /** Catalogs available synchronously (eager maps and eager globs). */
  readonly catalogs: Readonly<Record<string, Record<string, unknown>>>;
  /** Every locale the source provides. */
  readonly locales: readonly string[];
  readonly load: CatalogLoader | undefined;
  /** Builds the instance in place of `createIntl` (split namespaces add their hooks). */
  readonly create?:
    | ((options: ErasedIntlOptions, syntax: SyntaxAdapter) => IntlInstance<object, string, string>)
    | undefined;
}

/** `createIntl` options with their generics erased. */
export type ErasedIntlOptions = CreateIntlOptions<
  Record<string, object | undefined>,
  string,
  SyntaxAdapter
>;

const isGlobSource = (source: unknown): source is GlobSource =>
  isObj(source) && source["kind"] === "typedintl/glob" && isFn(source["resolve"]);

/** How `defineI18n` resolves its `load` source. */
export interface SourceSetup {
  /** Config `catalogs`: a pattern or a list of `{ pattern, mount }` drives the glob. */
  readonly catalogs: unknown;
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
  return (
    bundled?.locale === entry.locale &&
    (entry.namespace.length === 0 ||
      entry.namespace
        .split(".")
        .reduce<unknown>(
          (node, segment) => (isObj(node) ? own(node, segment) : undefined),
          bundled.catalog,
        ) !== undefined)
  );
}

const isMount = (entry: unknown): entry is CatalogMount =>
  isObj(entry) && typeof entry["pattern"] === "string";

/** The pattern forms of config `catalogs` (a pattern, or a list of `{ pattern, mount }`). */
function configuredPattern(catalogs: unknown): string | readonly CatalogMount[] | undefined {
  if (typeof catalogs === "string") return catalogs;
  return Array.isArray(catalogs) && catalogs.length > 0 && catalogs.every((entry) => isMount(entry))
    ? catalogs
    : undefined;
}

/** Resolve a glob source against the config pattern, known locales and lazy namespaces. */
export function resolveGlob(source: GlobSource, setup: SourceSetup): ResolvedSource {
  const entries = parseGlob(
    source.modules,
    source.pattern ?? configuredPattern(setup.catalogs),
    setup.locales,
  ).filter((entry) => !isBundled(entry, setup.bundled));
  const lazy = source.lazy ?? setup.lazy;
  // Indexed once: each load used to filter and search every entry of every locale.
  const bases = new Map<string, GlobEntry[]>();
  const byNamespace = new Map<string, GlobEntry>();
  for (const entry of entries) {
    const { locale, namespace } = entry;
    let base = bases.get(locale);
    if (base === undefined) bases.set(locale, (base = []));
    if (!lazy.includes(namespace)) base.push(entry);
    const id = `${locale}\0${namespace}`;
    if (!byNamespace.has(id)) byNamespace.set(id, entry);
  }
  const baseOf = (locale: string): GlobEntry[] => bases.get(locale) ?? [];
  const locales = [...bases.keys()];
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
    const entry = byNamespace.get(`${locale}\0${namespace}`);
    return entry === undefined
      ? undefined
      : toCatalog(await resolveEntry(entry), namespace.slice(namespace.lastIndexOf(".") + 1));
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
  if (isGlobSource(source)) return source.resolve(source, setup);
  return isObj(source) ? resolveMap(source) : { catalogs: {}, locales: [], load: undefined };
}
