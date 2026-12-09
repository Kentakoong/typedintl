import path from "node:path";
import { MagicString } from "magic-string";
import { compileGlobs, matchesAnyGlob } from "../project/source-provider.js";
import { cleanModuleId, type TransformCatalogResult } from "./transform.js";

/** The aliased specifier as a string literal (an import, `export from`, `import()` or `require`). */
const SPECIFIER_RE = /(["'])@typedintl\/core\/syntax\/icu\1/gu;

const compiled = new WeakMap<readonly string[], readonly RegExp[]>();

/**
 * Whether the importer `id` matches one of the plugin's `exclude` globs (relative to `root`; a
 * file above it keeps its `../` prefix), so it keeps the full ICU parser.
 *
 * @param id - Importer module id (absolute path, optionally with a query).
 * @param root - Project root the globs are relative to.
 * @param globs - The `exclude` option.
 * @returns `true` when the importer is excluded.
 */
export function isExcludedImporter(id: string, root: string, globs: readonly string[]): boolean {
  if (globs.length === 0) return false;
  let matchers = compiled.get(globs);
  if (matchers === undefined) {
    matchers = compileGlobs(globs);
    compiled.set(globs, matchers);
  }
  const rel = path.relative(root, cleanModuleId(id)).replaceAll("\\", "/");
  return !path.isAbsolute(rel) && matchesAnyGlob(rel, matchers);
}

/**
 * Point the `"@typedintl/core/syntax/icu"` specifiers of a module at the real parser module, so the
 * bundler's alias (keyed on that exact specifier) skips it: how `exclude` works where an alias
 * cannot depend on the importer (Turbopack, and webpack for consistency).
 *
 * @param code - Module source.
 * @param file - Module path (for the source map).
 * @param parserImport - Absolute path of the real `@typedintl/core/syntax/icu` module.
 * @returns The rewritten module, or `null` when it does not mention the specifier.
 */
export function redirectParserImports(
  code: string,
  file: string,
  parserImport: string,
): TransformCatalogResult | null {
  const output = new MagicString(code);
  for (const match of code.matchAll(SPECIFIER_RE)) {
    output.overwrite(match.index, match.index + match[0].length, JSON.stringify(parserImport));
  }
  if (!output.hasChanged()) return null;
  return {
    code: output.toString(),
    map: output.generateMap({ hires: "boundary", source: file, includeContent: true }),
  };
}
