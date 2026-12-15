import { normalizePosixPath } from "../project/source-provider.js";

const LOCALE_TOKEN = "{locale}";
const NAMESPACE_TOKEN = "{namespace}";
const PATTERN_PART = /\{(locale|namespace)\}|\{([^{}]*)\}|\*\*\/|\*|[.+?^$()|[\]\\]/gu;
const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/gu;

/** A `catalogs` pattern, optionally with a dotted `mount` prefix for the namespaces it matches. */
export interface CatalogPatternInput {
  readonly pattern: string;
  readonly mount?: string | undefined;
}

/** A catalogs pattern compiled for the CLI, which knows each file's path relative to the root. */
export interface CompiledCatalogPattern {
  /** The pattern as written. */
  readonly pattern: string;
  readonly mount: string;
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

/**
 * Locale and dotted namespace of a root-relative catalog file, from the first pattern that
 * matches it; `undefined` when none does (or the locale is not one of `locales`).
 */
export function matchCatalogFile(
  file: string,
  patterns: readonly CompiledCatalogPattern[],
  locales: readonly string[] | undefined,
): { readonly locale: string; readonly namespace: string } | undefined {
  const path = normalizePosixPath(file);
  for (const pattern of patterns) {
    const groups = pattern.regex.exec(path)?.groups;
    const locale = groups?.["locale"];
    if (locale === undefined || (locales !== undefined && !locales.includes(locale))) continue;
    const name = (groups?.["namespace"] ?? "").replaceAll("/", ".");
    // `locales/en/index.ts` of a locale-first pattern is a barrel; a namespace-first `index`
    // folder is a namespace.
    if (!pattern.namespaceFirst && name === "index") return undefined;
    return { locale, namespace: mounted(pattern.mount, name) };
  }
  return undefined;
}
