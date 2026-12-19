import path from "node:path";
import type { Node } from "oxc-parser";
import { importedAs } from "../../catalog/namespace-module.js";
import { lineOf, parse, walk } from "./ast.js";
import { importedSpecifiers, importsOf } from "./imports.js";
import { mayName } from "./outside.js";
import type { RunState } from "./plan.js";
import type { SpecifierResolver } from "./resolve.js";

const SPLIT_ENTRY = "@typedintl/core/split";
const DATA_STATEMENTS = new Set([
  "ImportDeclaration",
  "ExportNamedDeclaration",
  "ExportDefaultDeclaration",
  "ExportAllDeclaration",
  "VariableDeclaration",
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
]);
const CODE_NODES = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "FunctionDeclaration",
  "JSXElement",
  "JSXFragment",
]);

/** A module that put catalogs together, which namespace modules replace. */
export type CatalogIndex =
  /** `splitCatalog(import.meta.glob(…))`: a locale's index for the removed split loader. */
  | { readonly kind: "split" }
  /**
   * `{ common: { ...common } }`, default imports of namespace modules spread: a whole catalogue,
   * whose words those imports no longer are (they are namespaces now).
   */
  | { readonly kind: "whole"; readonly line: number; readonly names: readonly string[] };

/**
 * What `code` is, if it puts catalogs together: a split index, or a whole catalogue built of
 * namespace modules.
 *
 * @param file - The module (absolute).
 * @param code - Its source as the run leaves it.
 * @param resolver - Resolves its imports.
 * @param targets - The default-locale files of every namespace of the run.
 * @returns The kind, or `undefined` for any other module.
 */
export function catalogIndexOf(
  file: string,
  code: string,
  resolver: SpecifierResolver,
  targets: ReadonlySet<string>,
): CatalogIndex | undefined {
  const { program, ok } = parse(file, code);
  if (importedAs(program, "splitCatalog", SPLIT_ENTRY).size > 0) return { kind: "split" };
  // A module of data only (imports, declarations, exports), not a component spreading words.
  if (!ok || !program.body.every((statement) => DATA_STATEMENTS.has(statement.type))) {
    return undefined;
  }
  const namespaces = new Set<string>();
  for (const declaration of importsOf(program)) {
    const found = resolver.resolve(file, declaration.source.value);
    if (found.kind !== "file" || !targets.has(found.file)) continue;
    for (const specifier of declaration.specifiers) {
      if (specifier.type === "ImportDefaultSpecifier") namespaces.add(specifier.local.name);
    }
  }
  if (namespaces.size === 0) return undefined;
  const used: Node[] = [];
  const names = new Set<string>();
  let isCode = false;
  walk(program, (node) => {
    // Functions and markup: code (a component spreading words), not a catalogue.
    if (CODE_NODES.has(node.type)) isCode = true;
    // `{ ...common }`: the namespace spread as its words.
    const value = node.type === "SpreadElement" ? node.argument : undefined;
    if (value?.type === "Identifier" && namespaces.has(value.name)) {
      used.push(node);
      names.add(value.name);
    }
    return undefined;
  });
  const [first] = used;
  return first === undefined || isCode
    ? undefined
    : { kind: "whole", line: lineOf(code, first.start), names: [...names] };
}

/** A specifier of a final source the codemod cannot follow. */
export interface Unresolved {
  readonly file: string;
  readonly line: number;
  readonly specifier: string;
}

/** A line that imports a file. */
export interface ImportSite {
  readonly file: string;
  readonly line: number;
}

/** Files the final sources import, as their tools resolve them, and the aliases it cannot follow. */
export function importedFiles(
  state: RunState,
  files: readonly string[],
): {
  readonly imported: Set<string>;
  readonly unresolved: Unresolved[];
  readonly importers: Map<string, ImportSite[]>;
} {
  const imported = new Set<string>();
  const unresolved: Unresolved[] = [];
  const importers = new Map<string, ImportSite[]>();
  for (const file of files) {
    const code = state.plan.final(file);
    if (code === undefined) continue;
    for (const { specifier, start } of importedSpecifiers(file, code)) {
      const found = state.resolver.resolve(file, specifier);
      if (found.kind === "file") {
        imported.add(found.file);
        const sites = importers.get(found.file) ?? [];
        sites.push({ file, line: lineOf(code, start) });
        importers.set(found.file, sites);
      } else if (found.kind === "unresolved" && !specifier.startsWith(".")) {
        unresolved.push({ file, line: lineOf(code, start), specifier });
      }
    }
  }
  // What a file the run does not rewrite imports stays: a script, a service, a generated file.
  for (const { target, file, line, ignored } of state.outside) {
    if (target === undefined) continue;
    imported.add(target);
    if (!ignored) importers.set(target, [...(importers.get(target) ?? []), { file, line }]);
  }
  return { imported, unresolved, importers };
}

/**
 * Whether a file of its package the run does not rewrite may import `file`, by an alias that cannot
 * be followed: it stays, and the import is reported.
 */
export function mayBeImported(file: string, root: string, state: RunState): boolean {
  const { resolver, outside, findings } = state;
  const home = resolver.packageDirOf(path.dirname(file));
  const maybe = outside.find(
    (entry) =>
      entry.target === undefined &&
      mayName(entry.specifier, file) &&
      resolver.packageDirOf(path.dirname(entry.file)) === home,
  );
  if (maybe === undefined) return false;
  const importer = maybe.ignored ? "a file git ignores" : shownList(root, [maybe.file]);
  findings.push({
    file,
    message: `left in place: ${importer} imports "${maybe.specifier}", which may be it`,
  });
  return true;
}

export const shownList = (root: string, files: readonly string[]): string =>
  files.map((file) => path.relative(root, file).replaceAll("\\", "/")).join(", ");

/** The project's sources that put catalogs together (split indexes, whole catalogues). */
export function catalogIndexes(
  root: string,
  files: readonly string[],
  state: RunState,
  targets: ReadonlySet<string>,
): Map<string, CatalogIndex> {
  const indexes = new Map<string, CatalogIndex>();
  for (const file of files) {
    if (path.relative(root, file).startsWith("..") || targets.has(file)) continue;
    const code = state.plan.final(file);
    if (code === undefined) continue;
    const index = catalogIndexOf(file, code, state.resolver, targets);
    if (index !== undefined) indexes.set(file, index);
  }
  return indexes;
}

/** What {@link reportWholeIndexes} reads. */
interface WholeIndexes {
  /** The project's root, which the findings' paths are relative to. */
  readonly root: string;
  readonly indexes: ReadonlyMap<string, CatalogIndex>;
  /** The files deleted: their indexes go with them. */
  readonly unread: readonly string[];
  readonly importers: ReadonlyMap<string, readonly ImportSite[]>;
}

/** Report a whole catalogue that stays (something imports it), and each import of it. */
export function reportWholeIndexes(
  { root, indexes, unread, importers }: WholeIndexes,
  state: RunState,
): void {
  for (const [file, index] of indexes) {
    if (index.kind !== "whole" || unread.includes(file)) continue;
    const [first = "words"] = index.names;
    state.listed.add(file);
    state.findings.push({
      file,
      line: index.line,
      message: `builds a whole catalogue of namespace modules (${index.names.join(", ")}), whose default exports are namespaces now: type the words of each with WordsOf<typeof ${first}>, or delete it`,
    });
    for (const site of importers.get(file) ?? []) {
      state.findings.push({
        file: site.file,
        line: site.line,
        message: `imports ${shownList(root, [file])}, a whole catalogue built of namespace modules: the types it derives from it no longer hold the words`,
      });
    }
  }
}
