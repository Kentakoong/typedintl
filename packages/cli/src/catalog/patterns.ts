import { normalizePosixPath } from "../project/source-provider.js";

const LOCALE_TOKEN = "{locale}";
const NAMESPACE_TOKEN = "{namespace}";
const PATTERN_PART = /\{(locale|namespace)\}|\{([^{}]*)\}|\*\*\/|\*|[.+?^$()|[\]\\]/gu;
const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/gu;

/** A `catalogs` pattern, optionally with a dotted `mount` prefix for the namespaces it matches. */
export interface CatalogPatternInput {
  readonly pattern: string;
  readonly mount?: string | undefined;
  /** Only these namespaces (dotted, with the mount); every namespace when absent. */
  readonly namespaces?: readonly string[] | undefined;
}

/** A catalogs pattern compiled for the CLI, which knows each file's path relative to the root. */
export interface CompiledCatalogPattern {
  /** The pattern as written. */
  readonly pattern: string;
  readonly mount: string;
  /** The namespaces selected (with their parents and children); `undefined` for every one. */
  readonly namespaces?: readonly string[] | undefined;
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
  const mount = typeof input === "string" ? "" : (input.mount ?? "");
  const namespaces = typeof input === "string" ? undefined : input.namespaces;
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
    mount,
    ...(namespaces === undefined ? {} : { namespaces: [...namespaces] }),
    namespaceFirst,
    glob: toGlob(namespaceFirst ? "**" : "*"),
    barrels: pattern.includes(NAMESPACE_TOKEN) && !namespaceFirst ? toGlob("index") : undefined,
    regex: new RegExp(`^${source}$`, "u"),
  };
}

/** `name` under the dotted `mount` prefix. */
function mounted(mount: string, name: string): string {
  if (mount.length === 0) return name;
  return name.length === 0 ? mount : `${mount}.${name}`;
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
    return { locale, namespace: mounted(pattern.mount, name), entry };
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

/**
 * Whether a module of `namespace` holds keys a reader of `listed` needs: the module of `listed`
 * itself, of a parent (the whole-locale `""` included) or of a child.
 */
const holdsKeysOf = (namespace: string, listed: string): boolean =>
  namespace === listed ||
  namespace === "" ||
  namespace.startsWith(`${listed}.`) ||
  listed.startsWith(`${namespace}.`);

/**
 * Whether the pattern's `namespaces` select a module of `namespace` (every module without them).
 *
 * @param pattern - The pattern that matched the module.
 * @param namespace - The module's dotted namespace.
 * @returns `true` when the module is part of the app's catalog.
 */
export function isSelected(
  pattern: CompiledCatalogPattern | undefined,
  namespace: string,
): boolean {
  const listed = pattern?.namespaces;
  return listed === undefined || listed.some((name) => holdsKeysOf(namespace, name));
}

/**
 * The listed `namespaces` no file of their pattern holds (as itself or as a parent of its
 * namespace), one message each: a mistyped name, or a missing mount prefix, fails loudly.
 *
 * @param patterns - The config's compiled patterns.
 * @param matches - Every matched catalog file (before selection), with its pattern.
 * @returns The problems, empty when every listed namespace is held.
 */
export function unheldNamespaces(
  patterns: readonly CompiledCatalogPattern[],
  matches: readonly PatternMatch[],
): string[] {
  const problems: string[] = [];
  for (const [entry, pattern] of patterns.entries()) {
    for (const name of pattern.namespaces ?? []) {
      const held = matches.some(
        (match) =>
          match.entry === entry &&
          (match.namespace === name || match.namespace.startsWith(`${name}.`)),
      );
      if (held) continue;
      const hint =
        pattern.mount.length > 0 && !name.startsWith(`${pattern.mount}.`) && name !== pattern.mount
          ? ` (namespaces carry the mount: "${pattern.mount}.${name}"?)`
          : "";
      problems.push(
        `catalogs entry ${JSON.stringify(pattern.pattern)} lists the namespace ${JSON.stringify(name)}, which none of its files holds${hint}.`,
      );
    }
  }
  return problems;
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
