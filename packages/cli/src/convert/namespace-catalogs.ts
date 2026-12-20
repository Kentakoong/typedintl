/**
 * `typedintl migrate --from json` in a project of namespace modules: each catalog becomes a language
 * file of its namespace, in the form of its siblings, and no barrel is written (such a project
 * passes no `messages`, so nothing would import one).
 */

import { isNamespaceSource } from "../catalog/namespace-module.js";
import { type CompiledCatalogPattern, matchCatalogEntry } from "../catalog/patterns.js";
import { catalogGlobs } from "../precompile/transform.js";
import type { CliConfig } from "../project/config.js";
import { localeSpecifier } from "../project/locale-imports.js";
import type { SourceProvider } from "../types.js";
import { jsonLanguageFile } from "./namespaces/catalogs.js";

export type { CompiledCatalogPattern };

const CODE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/u;

/**
 * The project's `catalogs` patterns when its namespaces are modules: a default-locale catalog module
 * default-exports `defineMessages(...)`. `undefined` for a whole-catalog project, or one with no
 * `catalogs` pattern.
 *
 * @param config - The project's config.
 * @param sources - Its files.
 * @returns The patterns, or `undefined`.
 */
export async function namespaceCatalogs(
  config: Pick<CliConfig, "catalogs" | "catalogPatterns" | "defaultLocale" | "exclude" | "locales">,
  sources: SourceProvider,
): Promise<readonly CompiledCatalogPattern[] | undefined> {
  const patterns = config.catalogPatterns;
  if (patterns === undefined || patterns.length === 0) return undefined;
  const files = await sources.listFiles(catalogGlobs(config), config.exclude);
  const mains = files.filter(
    (file) =>
      CODE_EXT_RE.test(file) &&
      matchCatalogEntry(file, patterns, config.locales)?.locale === config.defaultLocale,
  );
  for (const file of mains) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- the first namespace module decides
    if (isNamespaceSource(await sources.readFile(file), file)) return patterns;
  }
  return undefined;
}

/**
 * The language file a catalog's words become at `targetPath`: the main language's
 * `defineMessages({ ... })`, every other one's words `satisfies TranslationOf<typeof ns>`, its
 * namespace imported by name (`#locales/<namespace>`).
 *
 * @param targetPath - Where it is written, relative to the project's root.
 * @param words - The catalog's words.
 * @param project - The default locale, the config's patterns and locales.
 * @returns Its locale and source; `undefined` when the patterns name no namespace there.
 */
export function namespaceLanguageFile(
  targetPath: string,
  words: Readonly<Record<string, unknown>>,
  project: {
    readonly defaultLocale: string;
    readonly patterns: readonly CompiledCatalogPattern[];
    readonly locales: readonly string[] | undefined;
  },
): { readonly locale: string; readonly content: string } | undefined {
  const found = matchCatalogEntry(targetPath, project.patterns, project.locales);
  if (found === undefined || found.namespace.length === 0) return undefined;
  const content = jsonLanguageFile(JSON.stringify(words), {
    main: found.locale === project.defaultLocale,
    namespace: found.namespace,
    specifier: localeSpecifier(found.namespace),
  });
  return { locale: found.locale, content };
}
