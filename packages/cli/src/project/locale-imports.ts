import { existsSync } from "node:fs";
import path from "node:path";
import type { CliConfig } from "./config.js";

/**
 * A namespace is imported by a name that holds no language: `#locales/checkout`, through one entry
 * of the package's `package.json` `imports` that maps every namespace to its default locale's file.
 * The entry follows the config: the `catalogs` pattern with the default locale in place of
 * `{locale}` and `*` in place of `{namespace}`.
 *
 * ```json
 * { "imports": { "#locales/*": "./src/locales/*\/en.ts" } }
 * ```
 *
 * A workspace package whose namespaces other packages import also exports the same target under
 * `./locales/*`, so an app writes `@acme/ui/locales/button`.
 */

/** The prefix of a namespace's specifier inside its package. */
export const LOCALE_IMPORTS_PREFIX = "#locales/";
/** The `imports` key that maps namespaces to their default locale's files. */
export const LOCALE_IMPORTS_KEY = `${LOCALE_IMPORTS_PREFIX}*`;
/** The `exports` key a package that shares its namespaces maps to the same files. */
export const LOCALE_EXPORTS_KEY = "./locales/*";

const LOCALE_TOKEN = "{locale}";
const NAMESPACE_TOKEN = "{namespace}";
const CODE_EXT_RE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
const GLOB_META_RE = /[*?[\]{}]/u;

/** The entry's target, or why the config cannot have one. */
export type LocaleImportsTarget =
  | { readonly target: string; readonly problem?: undefined }
  | { readonly target?: undefined; readonly problem: string };

/**
 * The target `#locales/*` maps to in the package at `packageDir`.
 *
 * @param config - The project's config (its `catalogs` pattern and default locale).
 * @param projectRoot - The directory of the project's config.
 * @param packageDir - The directory of the `package.json` holding the entry.
 * @returns The target (`./src/locales/*\/en.ts`), or a problem.
 */
export function localeImportsTarget(
  config: Pick<CliConfig, "catalogPatterns" | "defaultLocale">,
  projectRoot: string,
  packageDir: string,
): LocaleImportsTarget {
  const patterns = config.catalogPatterns ?? [];
  const [first] = patterns;
  if (patterns.length !== 1 || first === undefined) {
    return {
      problem:
        'namespaces are imported through package imports, which needs one catalogs pattern with {locale} and {namespace} (as "src/locales/{locale}/{namespace}.ts")',
    };
  }
  const { pattern } = first;
  if (!pattern.includes(LOCALE_TOKEN) || !pattern.includes(NAMESPACE_TOKEN)) {
    return { problem: `the catalogs pattern "${pattern}" needs {locale} and {namespace}` };
  }
  const filled = pattern.replaceAll(LOCALE_TOKEN, config.defaultLocale);
  const rest = filled.replace(NAMESPACE_TOKEN, "");
  if (filled.split(NAMESPACE_TOKEN).length !== 2 || GLOB_META_RE.test(rest)) {
    return {
      problem: `the catalogs pattern "${pattern}" must name one file per namespace and locale (no other wildcards)`,
    };
  }
  if (!CODE_EXT_RE.test(filled)) {
    return {
      problem: `the catalogs pattern "${pattern}" must name TypeScript or JavaScript modules: language files default-export defineMessages({ ... })`,
    };
  }
  const file = path.join(projectRoot, filled.replace(NAMESPACE_TOKEN, "*"));
  const relative = path.relative(packageDir, file).replaceAll("\\", "/");
  return { target: relative.startsWith("../") ? relative : `./${relative}` };
}

/**
 * The specifier code imports a namespace by, inside its package.
 *
 * @param namespace - The dotted namespace (`pages.checkout`).
 * @returns `#locales/pages/checkout`.
 */
export const localeSpecifier = (namespace: string): string =>
  `${LOCALE_IMPORTS_PREFIX}${namespace.replaceAll(".", "/")}`;

/**
 * The specifier another package imports a namespace by.
 *
 * @param packageName - The name of the package that owns the namespace.
 * @param namespace - The dotted namespace.
 * @returns `@acme/ui/locales/button`.
 */
export const exportedLocaleSpecifier = (packageName: string, namespace: string): string =>
  `${packageName}/locales/${namespace.replaceAll(".", "/")}`;

/** The string an `imports` or `exports` entry maps to (its `default` or `import` condition). */
export function entryTarget(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  for (const condition of ["import", "default"]) {
    const found = entryTarget(Reflect.get(value, condition));
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * What is wrong with a package's `#locales/*` entry, if anything: missing, pointing at another
 * locale than the config's default, or not following the catalogs pattern.
 *
 * @param manifest - The parsed `package.json`.
 * @param expected - {@link localeImportsTarget}'s target.
 * @param config - The project's locales and default locale.
 * @returns A message, or `undefined` when the entry is right.
 */
export function localeImportsProblem(
  manifest: unknown,
  expected: string,
  config: Pick<CliConfig, "defaultLocale" | "locales">,
): string | undefined {
  const imports: unknown =
    typeof manifest === "object" && manifest !== null
      ? Reflect.get(manifest, "imports")
      : undefined;
  const value: unknown =
    typeof imports === "object" && imports !== null
      ? Reflect.get(imports, LOCALE_IMPORTS_KEY)
      : undefined;
  if (value === undefined) {
    return `package.json has no "imports" entry "${LOCALE_IMPORTS_KEY}": "${expected}"`;
  }
  const actual = entryTarget(value);
  if (actual === expected) return undefined;
  if (actual !== undefined) {
    const other = (config.locales ?? []).find(
      (locale) =>
        locale !== config.defaultLocale &&
        actual === swapLocale(expected, config.defaultLocale, locale),
    );
    if (other !== undefined) {
      return `"${LOCALE_IMPORTS_KEY}" points at the ${other} files ("${actual}"), not the default locale ${config.defaultLocale}'s ("${expected}")`;
    }
  }
  return `"${LOCALE_IMPORTS_KEY}" maps to ${JSON.stringify(actual ?? value)}, not the catalogs pattern's "${expected}"`;
}

/** `target` with the locale segment `from` replaced by `to` (whole path segments or file names). */
function swapLocale(target: string, from: string, to: string): string {
  return target
    .split("/")
    .map((segment) =>
      segment === from ? to : segment.replace(new RegExp(`^${escape(from)}(\\.)`, "u"), `${to}$1`),
    )
    .join("/");
}

const escape = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * The directory of the nearest `package.json` at or above `dir`, up to `stop` (inclusive).
 *
 * @param dir - Where to start.
 * @param stop - The last directory to look in (the workspace root).
 * @returns The directory, or `undefined`.
 */
export function packageDirOf(dir: string, stop: string): string | undefined {
  let current = path.resolve(dir);
  const last = path.resolve(stop);
  for (;;) {
    if (existsSync(path.join(current, "package.json"))) return current;
    const parent = path.dirname(current);
    if (current === last || parent === current) return undefined;
    current = parent;
  }
}
