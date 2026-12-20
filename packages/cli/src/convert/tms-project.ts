/**
 * `typedintl export` and `import` on a project's catalog modules: a locale's words read from its
 * namespace language files, nested by namespace, and translations written back into them.
 */

import { isObj } from "@typedintl/shared";
import type { Expression, Program } from "oxc-parser";
import {
  catalogFilesInMergeOrder,
  type ListedCatalogFile,
  parseModuleCatalog,
} from "../catalog/catalog.js";
import { defineCallOf, topLevelConsts } from "../catalog/namespace-module.js";
import { matchCatalogEntry } from "../catalog/patterns.js";
import type { CliConfig } from "../project/config.js";
import { localeSpecifier } from "../project/locale-imports.js";
import type { SourceProvider } from "../types.js";
import { parse } from "./namespaces/ast.js";
import { languageFile, objectLiteral } from "./namespaces/catalogs.js";

const JSON_EXT_RE = /\.json$/iu;
type ParsedValueNode = ReturnType<typeof parseModuleCatalog>;

const GLOB_META_RE = /[*?[\]{}]/u;

/** The plain value of a catalog tree. */
function plainValue(node: ParsedValueNode): unknown {
  if (node.kind === "string") return node.value;
  if (node.kind === "array") return node.value.map((item) => plainValue(item));
  return Object.fromEntries([...node.value].map(([key, child]) => [key, plainValue(child)]));
}

/**
 * The words of one catalog file: a JSON object, or the catalog object of a module (a language
 * file's `defineMessages({ ... })` or `{ ... } satisfies TranslationOf<…>`), read without running it.
 *
 * @param sources - Reads the file.
 * @param file - Its path, relative to the root.
 * @returns The words.
 * @throws When the file does not parse, or is not an object.
 */
export async function readCatalogWords(
  sources: SourceProvider,
  file: string,
): Promise<Record<string, unknown>> {
  const content = await sources.readFile(file);
  const value: unknown = JSON_EXT_RE.test(file)
    ? JSON.parse(content)
    : plainValue(parseModuleCatalog(file, content));
  if (!isObj(value)) throw new Error(`Expected a catalog object in ${file}`);
  return value;
}

/** `words` merged into `target` at the dotted `namespace` (objects merge; a later value wins). */
function mergeAt(target: Record<string, unknown>, namespace: string, words: unknown): void {
  let node = target;
  const segments = namespace === "" ? [] : namespace.split(".");
  for (const segment of segments.slice(0, -1)) {
    const current = node[segment];
    const next: Record<string, unknown> = isObj(current) ? current : {};
    node[segment] = next;
    node = next;
  }
  const last = segments.at(-1);
  if (last === undefined) {
    if (isObj(words)) deepMerge(node, words);
    return;
  }
  const current = node[last];
  if (isObj(current) && isObj(words)) deepMerge(current, words);
  else node[last] = words;
}

function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(source)) {
    const current = target[key];
    if (isObj(current) && isObj(value)) deepMerge(current, value);
    else target[key] = value;
  }
}

/**
 * A locale's words across the config's catalog modules, each namespace nested at its dotted path
 * (`checkout.title` for `title` in the `checkout` namespace), merged in the order the runtime
 * merges them.
 *
 * @param sources - Reads the files.
 * @param config - The project's config.
 * @param locale - The locale.
 * @returns The words.
 * @throws When the config lists no catalog of `locale`.
 */
export async function projectWords(
  sources: SourceProvider,
  config: CliConfig,
  locale: string,
): Promise<Record<string, unknown>> {
  const listed = (await catalogFilesInMergeOrder(sources, config)).filter(
    (entry) => entry.locale === locale,
  );
  if (listed.length === 0) {
    throw new Error(`The config's "catalogs" list no catalog of the locale "${locale}".`);
  }
  const words: Record<string, unknown> = {};
  const read = await Promise.all(listed.map((entry) => readCatalogWords(sources, entry.file)));
  for (const [at, entry] of listed.entries()) mergeAt(words, entry.namespace, read[at]);
  return words;
}

const depth = (namespace: string): number => (namespace === "" ? 0 : namespace.split(".").length);

/** What {@link writeProjectWords} did. */
export interface WrittenWords {
  /** The language files written, in namespace order. */
  readonly files: readonly string[];
  /** Imported keys that fall in no namespace of the project (dotted). */
  readonly unplaced: readonly string[];
}

/** The words below the dotted `namespace`, taken out of `words` (`undefined` when none). */
function takeAt(
  words: Record<string, unknown>,
  namespace: string,
): Record<string, unknown> | undefined {
  const segments = namespace.split(".");
  let node: unknown = words;
  for (const segment of segments.slice(0, -1)) {
    node = isObj(node) ? node[segment] : undefined;
  }
  const last = segments.at(-1) ?? "";
  if (!isObj(node) || !isObj(node[last])) return undefined;
  const taken = node[last];
  delete node[last];
  return taken;
}

/** The dotted keys of the messages left in `words`. */
function leafKeys(words: unknown, prefix = ""): string[] {
  if (!isObj(words) && !Array.isArray(words)) return prefix === "" ? [] : [prefix];
  const entries = Array.isArray(words) ? [...words.entries()] : Object.entries(words);
  return entries.flatMap(([key, value]) =>
    leafKeys(value, prefix === "" ? String(key) : `${prefix}.${key}`),
  );
}

/** Where the language file of `namespace` in `locale` goes, from its main language's file. */
function languagePath(
  config: CliConfig,
  main: ListedCatalogFile,
  locale: string,
): string | undefined {
  const patterns = config.catalogPatterns ?? [];
  const found = matchCatalogEntry(main.file, patterns, undefined);
  const pattern = found === undefined ? undefined : patterns[found.entry];
  if (pattern === undefined) return undefined;
  const namespace = pattern.namespaceFirst ? main.namespace.replaceAll(".", "/") : main.namespace;
  const file = pattern.pattern.replaceAll("{locale}", locale).replaceAll("{namespace}", namespace);
  return GLOB_META_RE.test(file) ? undefined : file.replace(/^\.\//u, "");
}

const unwrapValue = (expression: Expression): Expression => {
  let node = expression;
  while (
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSAsExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "ParenthesizedExpression"
  ) {
    node = node.expression;
  }
  return node;
};

/** The default export's expression, unwrapped. */
function defaultExportOf(program: Program): Expression | undefined {
  for (const stmt of program.body) {
    if (stmt.type !== "ExportDefaultDeclaration") continue;
    const { declaration } = stmt;
    if (
      declaration.type === "FunctionDeclaration" ||
      declaration.type === "ClassDeclaration" ||
      declaration.type === "TSInterfaceDeclaration" ||
      declaration.type === "TSDeclareFunction"
    ) {
      return undefined;
    }
    return unwrapValue(declaration);
  }
  return undefined;
}

/** The object literal a language file holds its words in, by offsets. */
function wordsRange(program: Program): { start: number; end: number } | undefined {
  const call = defineCallOf(program);
  let value: Expression | undefined = call === undefined ? undefined : unwrapValue(call.argument);
  if (value === undefined) {
    value = defaultExportOf(program);
    if (value?.type === "Identifier") {
      const init = topLevelConsts(program).get(value.name);
      value = init === undefined ? undefined : unwrapValue(init);
    }
  }
  return value?.type === "ObjectExpression" ? { start: value.start, end: value.end } : undefined;
}

/**
 * The language file `file` with `words`: an existing file keeps everything but its words object
 * (imports, comments, the check), a new one is written in the form of its role.
 */
async function languageFileWith(
  sources: SourceProvider,
  file: string,
  words: Record<string, unknown>,
  role: { readonly main: boolean; readonly namespace: string },
): Promise<string> {
  let code: string | undefined;
  try {
    code = await sources.readFile(file);
  } catch {
    code = undefined;
  }
  if (code !== undefined) {
    const parsed = parse(file, code);
    const range = parsed.ok ? wordsRange(parsed.program) : undefined;
    if (range !== undefined) {
      return `${code.slice(0, range.start)}${objectLiteral(words)}${code.slice(range.end)}`;
    }
  }
  return languageFile(words, { ...role, specifier: localeSpecifier(role.namespace) });
}

/**
 * Write imported words into the language files of `locale`, one per namespace of the project (its
 * default locale's modules). A key goes to the deepest namespace it is below; a language file that
 * exists keeps all but its words, a new one is placed by the config's catalogs pattern.
 *
 * @param sources - Reads and writes the files.
 * @param config - The project's config.
 * @param locale - The locale the words translate into.
 * @param words - The words, nested by namespace (as {@link projectWords} returns them).
 * @returns The files written, and the keys no namespace holds.
 * @throws When the project has no namespace modules, or a new language file has no path.
 */
export async function writeProjectWords(
  sources: SourceProvider,
  config: CliConfig,
  locale: string,
  words: Record<string, unknown>,
): Promise<WrittenWords> {
  const listed = await catalogFilesInMergeOrder(sources, config);
  const mains = listed.filter((entry) => entry.locale === config.defaultLocale);
  if (mains.length === 0) {
    throw new Error(
      `The config's "catalogs" list no catalog of the default locale "${config.defaultLocale}".`,
    );
  }
  const remaining = structuredClone(words);
  // Deepest first: a child namespace's words are not its parent's.
  const byDepth = mains.toSorted((left, right) => depth(right.namespace) - depth(left.namespace));
  const planned: { file: string; content: Promise<string> }[] = [];
  for (const main of byDepth) {
    const taken = main.namespace === "" ? remaining : takeAt(remaining, main.namespace);
    if (taken === undefined) continue;
    const own = listed.find(
      (entry) => entry.locale === locale && entry.namespace === main.namespace,
    )?.file;
    const file = own ?? languagePath(config, main, locale);
    if (file === undefined) {
      throw new Error(
        `No language file of the namespace "${main.namespace}" in "${locale}", and the config's catalogs pattern names no single path for one: create ${main.file}'s counterpart first.`,
      );
    }
    const role = { main: locale === config.defaultLocale, namespace: main.namespace };
    planned.push({ file, content: languageFileWith(sources, file, taken, role) });
  }
  const unplaced = mains.some((main) => main.namespace === "") ? [] : leafKeys(remaining);
  const contents = await Promise.all(planned.map((entry) => entry.content));
  await Promise.all(planned.map((entry, at) => sources.writeFile(entry.file, contents[at] ?? "")));
  return { files: planned.map((entry) => entry.file).toSorted(), unplaced };
}
