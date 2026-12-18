import { normalizePosixPath } from "../project/source-provider.js";

const LOCALE_TOKEN = "{locale}";
const NAMESPACE_TOKEN = "{namespace}";
const PATTERN_PART = /\{(locale|namespace)\}|\{([^{}]*)\}|\*\*\/|\*|[.+?^$()|[\]\\]/gu;
const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/gu;

/** A `catalogs` list entry: `{ pattern }`. */
export interface CatalogPatternInput {
  readonly pattern: string;
}

/** A catalogs pattern compiled for the CLI, which knows each file's path relative to the root. */
export interface CompiledCatalogPattern {
  /** The pattern as written. */
  readonly pattern: string;
  /** Whether `{namespace}` comes before `{locale}` (the namespace is then a folder path). */
  readonly namespaceFirst: boolean;
  /** Glob that lists the pattern's files. */
  readonly glob: string;
  /**
   * Glob of `index` barrels in the namespace position of a locale-first pattern, excluded from the
   * listing. A namespace-first pattern has none: its namespace is a folder path, and an `index`
   * folder (a route's index page) is a namespace like any other.
   */
  readonly barrels: string | undefined;
  /** Matches a root-relative POSIX path; groups `locale` and `namespace`. */
  readonly regex: RegExp;
}

/** Whether `{namespace}` comes before `{locale}` in `pattern`. */
export function isNamespaceFirst(pattern: string): boolean {
  const namespaceAt = pattern.indexOf(NAMESPACE_TOKEN);
  return namespaceAt !== -1 && namespaceAt < pattern.indexOf(LOCALE_TOKEN);
}

/**
 * Compile a `catalogs` pattern. Locale first (`locales/{locale}/{namespace}.ts`): one namespace
 * segment. Namespace first (`locales/{namespace}/{locale}.ts`): the namespace is the folder path,
 * dotted (`locales/pages/auth/en.ts` → `pages.auth`).
 */
export function compileCatalogPattern(input: string | CatalogPatternInput): CompiledCatalogPattern {
  const raw = typeof input === "string" ? input : input.pattern;
  const pattern = normalizePosixPath(raw);
  const namespaceFirst = isNamespaceFirst(pattern);
  const toGlob = (namespace: string): string =>
    pattern.replaceAll(LOCALE_TOKEN, "*").replaceAll(NAMESPACE_TOKEN, namespace);
  const source = pattern.replaceAll(
    PATTERN_PART,
    (match: string, token: string | undefined, alternatives: string | undefined) => {
      if (token === "locale") return "(?<locale>[^/]+)";
      if (token === "namespace") return namespaceFirst ? "(?<namespace>.+)" : "(?<namespace>[^/]+)";
      if (alternatives !== undefined) {
        return `(?:${alternatives
          .split(",")
          .map((alternative) => alternative.replaceAll(REGEXP_SPECIAL, String.raw`\$&`))
          .join("|")})`;
      }
      if (match === "**/") return "(?:[^/]+/)*";
      return match === "*" ? "[^/]*" : `\\${match}`;
    },
  );
  return {
    pattern: raw,
    namespaceFirst,
    glob: toGlob(namespaceFirst ? "**" : "*"),
    barrels: pattern.includes(NAMESPACE_TOKEN) && !namespaceFirst ? toGlob("index") : undefined,
    regex: new RegExp(`^${source}$`, "u"),
  };
}

/** A catalog file matched by a pattern: its locale, namespace, and the pattern's position. */
export interface PatternMatch {
  readonly locale: string;
  readonly namespace: string;
  /** Index of the pattern in the config's `catalogs` (a later one wins on merge). */
  readonly entry: number;
}

/**
 * Locale, dotted namespace and pattern of a root-relative catalog file, from the first pattern
 * that matches it; `undefined` when none does (or the locale is not one of `locales`).
 */
export function matchCatalogEntry(
  file: string,
  patterns: readonly CompiledCatalogPattern[],
  locales: readonly string[] | undefined,
): PatternMatch | undefined {
  const path = normalizePosixPath(file);
  for (const [entry, pattern] of patterns.entries()) {
    const groups = pattern.regex.exec(path)?.groups;
    const locale = groups?.["locale"];
    if (locale === undefined || (locales !== undefined && !locales.includes(locale))) continue;
    const name = (groups?.["namespace"] ?? "").replaceAll("/", ".");
    // `locales/en/index.ts` of a locale-first pattern is a barrel; a namespace-first `index`
    // folder is a namespace.
    if (!pattern.namespaceFirst && name === "index") return undefined;
    return { locale, namespace: name, entry };
  }
  return undefined;
}

/**
 * Locale and dotted namespace of a root-relative catalog file, from the first pattern that
 * matches it; `undefined` when none does (or the locale is not one of `locales`).
 */
export function matchCatalogFile(
  file: string,
  patterns: readonly CompiledCatalogPattern[],
  locales: readonly string[] | undefined,
): { readonly locale: string; readonly namespace: string } | undefined {
  const match = matchCatalogEntry(file, patterns, locales);
  return match === undefined ? undefined : { locale: match.locale, namespace: match.namespace };
}

const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : Number(left > right);

/** Namespaces in tree order: a parent before its children, siblings by code unit. */
function byNamespace(left: string, right: string): number {
  const lefts = left === "" ? [] : left.split(".");
  const rights = right === "" ? [] : right.split(".");
  for (let at = 0; at < Math.min(lefts.length, rights.length); at++) {
    const order = byCodeUnit(lefts[at] ?? "", rights[at] ?? "");
    if (order !== 0) return order;
  }
  return lefts.length - rights.length;
}

/** What places a catalog module in the merge. */
export interface MergeKey {
  /** Position of its `catalogs` entry in the config (0 for globs and per-locale maps). */
  readonly entry: number;
  readonly namespace: string;
  /** Its path, relative to the root. */
  readonly path: string;
}

/**
 * The order catalog modules merge in, later keys winning, alike in `typedintl check`, the Vite
 * plugin's indexes and their `Catalog` type: config order (a later `catalogs` entry wins), then
 * within an entry a namespace before its children (the more specific module wins), then by path.
 *
 * @param left - A module.
 * @param right - Another.
 * @returns A sort comparison.
 */
export const compareMergeOrder = (left: MergeKey, right: MergeKey): number =>
  left.entry - right.entry ||
  byNamespace(left.namespace, right.namespace) ||
  byCodeUnit(left.path, right.path);
