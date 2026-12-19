import { statSync } from "node:fs";
import path from "node:path";
import type { MagicString } from "magic-string";
import type { ImportDeclaration, Node, Program } from "oxc-parser";
import { parse, staticString, walk } from "./ast.js";
import { removeListItem } from "./edit.js";

const RESOLVE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const JS_EXT_RE = /\.([cm]?)jsx?$/u;

const isFile = (file: string): boolean =>
  statSync(file, { throwIfNoEntry: false })?.isFile() === true;

/**
 * The file a relative specifier names, as a bundler resolves it: as written, with a source
 * extension, as `index`, or a `.js` specifier written for its `.ts` source.
 *
 * @param from - The importing file (absolute).
 * @param specifier - The specifier.
 * @returns The absolute file, or `undefined` for a bare specifier or a missing file.
 */
export function resolveRelative(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return undefined;
  const base = path.resolve(path.dirname(from), specifier);
  const candidates = [
    base,
    ...RESOLVE_EXTENSIONS.map((extension) => `${base}${extension}`),
    ...RESOLVE_EXTENSIONS.map((extension) => path.join(base, `index${extension}`)),
  ];
  if (JS_EXT_RE.test(base)) {
    candidates.push(base.replace(JS_EXT_RE, ".$1ts"), base.replace(JS_EXT_RE, ".$1tsx"));
  }
  return candidates.find((candidate) => isFile(candidate));
}

/** The import declarations of a module. */
export const importsOf = (program: Program): ImportDeclaration[] =>
  program.body.filter((statement) => statement.type === "ImportDeclaration");

/** Whether an identifier names a property (`a.b`, `{ b: 1 }`, `A.B` in a type), not a binding. */
export function isPropertyName(node: Node, parent: Node | undefined): boolean {
  if (parent?.type === "MemberExpression") return parent.property === node && !parent.computed;
  if (parent?.type === "TSQualifiedName") return parent.right === node;
  if (parent?.type === "Property")
    return parent.key === node && !parent.computed && !parent.shorthand;
  if (parent?.type === "TSPropertySignature") return parent.key === node && !parent.computed;
  return false;
}

/**
 * Names a module reads: identifiers outside its imports, but not property names (`a.name`,
 * `{ name: 1 }`) or type member keys. Ranges in `skip` (code that is being replaced) are left out.
 *
 * @param program - The module.
 * @param skip - `[start, end)` ranges to leave out.
 * @returns The names.
 */
export function referencedNames(
  program: Program,
  skip: readonly (readonly [number, number])[] = [],
): Set<string> {
  const names = new Set<string>();
  const skipped = (node: Node): boolean =>
    skip.some(([start, end]) => node.start >= start && node.end <= end);
  walk(program, (node, parents) => {
    if (node.type === "ImportDeclaration" || skipped(node)) return false;
    if (node.type === "Identifier" && !isPropertyName(node, parents.at(-1))) names.add(node.name);
    return undefined;
  });
  return names;
}

/** Local names bound by a module's imports. */
export function importedNames(program: Program): Set<string> {
  const names = new Set<string>();
  for (const declaration of importsOf(program)) {
    for (const specifier of declaration.specifiers) names.add(specifier.local.name);
  }
  return names;
}

/**
 * Remove the import bindings in `unused` (with their declaration once none is left; a
 * side-effect import stays).
 *
 * @param edit - The file's edits.
 * @param code - The file's source.
 * @param program - The module.
 * @param unused - Local names to remove.
 * @returns The specifiers of the declarations removed entirely.
 */
export function removeImports(
  edit: MagicString,
  code: string,
  program: Program,
  unused: ReadonlySet<string>,
): string[] {
  const removed: string[] = [];
  for (const declaration of importsOf(program)) {
    const { specifiers } = declaration;
    if (specifiers.length === 0) continue;
    const gone = specifiers.filter((specifier) => unused.has(specifier.local.name));
    if (gone.length === 0) continue;
    if (gone.length === specifiers.length) {
      removeStatement(edit, code, declaration);
      removed.push(declaration.source.value);
      continue;
    }
    removeSpecifiers(edit, code, declaration, unused);
    typesAlone(edit, declaration, unused);
  }
  return removed;
}

/**
 * Types alone are left of a declaration: `import { type A }` would keep a bare import of the module
 * (under `verbatimModuleSyntax`), so it becomes `import type { A }`.
 */
function typesAlone(
  edit: MagicString,
  declaration: ImportDeclaration,
  unused: ReadonlySet<string>,
): void {
  if (declaration.importKind === "type") return;
  const kept = declaration.specifiers.filter((specifier) => !unused.has(specifier.local.name));
  const types = kept.filter(
    (specifier) => specifier.type === "ImportSpecifier" && specifier.importKind === "type",
  );
  if (kept.length === 0 || types.length !== kept.length) return;
  edit.appendLeft(declaration.start + "import".length, " type");
  for (const specifier of types) {
    if (specifier.type === "ImportSpecifier")
      edit.remove(specifier.start, specifier.imported.start);
  }
}

/** Remove some named specifiers of a declaration that keeps others. */
function removeSpecifiers(
  edit: MagicString,
  code: string,
  declaration: ImportDeclaration,
  unused: ReadonlySet<string>,
): void {
  const { specifiers } = declaration;
  const named = specifiers.filter((specifier) => specifier.type === "ImportSpecifier");
  const keptNamed = named.filter((specifier) => !unused.has(specifier.local.name));
  const first = specifiers[0];
  if (keptNamed.length === 0 && named.length > 0 && first !== undefined) {
    // `import a, { b } from` without `b`: drop the braces with it.
    const lastNamed = named.at(-1);
    if (lastNamed !== undefined) {
      const close = code.indexOf("}", lastNamed.end);
      edit.remove(first.end, close + 1);
    }
  } else {
    for (const [index, specifier] of named.entries()) {
      if (unused.has(specifier.local.name)) removeListItem(edit, code, named, index);
    }
  }
  if (first?.type !== "ImportSpecifier" && unused.has(first?.local.name ?? "")) {
    const second = specifiers[1];
    if (first !== undefined && second !== undefined) edit.remove(first.start, second.start);
  }
}

/** Remove a top-level statement with its line. */
export function removeStatement(edit: MagicString, code: string, statement: Node): void {
  const start = code.lastIndexOf("\n", statement.start - 1) + 1;
  const before = code.slice(start, statement.start);
  let end = statement.end;
  while (code[end] === " " || code[end] === "\t") end++;
  if (code[end] === "\r") end++;
  if (code[end] === "\n") end++;
  edit.remove(before.trim() === "" ? start : statement.start, end);
}

/** One import to add: a default import of a module, or named imports. */
export interface ImportRequest {
  readonly specifier: string;
  /** Default binding. */
  readonly defaultName?: string | undefined;
  /** Named bindings (`type X` for a type-only one). */
  readonly names?: readonly string[] | undefined;
  /** `import type …`. */
  readonly typeOnly: boolean;
}

/** The statement for an import. */
function importText(request: ImportRequest): string {
  const parts: string[] = [];
  if (request.defaultName !== undefined) parts.push(request.defaultName);
  const names = request.names ?? [];
  if (names.length > 0) parts.push(`{ ${names.join(", ")} }`);
  return `import ${request.typeOnly ? "type " : ""}${parts.join(", ")} from ${JSON.stringify(request.specifier)};`;
}

/**
 * Add named imports to an existing `import { … } from "<specifier>"` of the module, if there is
 * one (`type X` inline in a value import, `X` in a type-only one).
 *
 * @returns Whether they were added.
 */
function mergeNamed(
  edit: MagicString,
  program: Program,
  specifier: string,
  names: readonly { readonly name: string; readonly type: boolean }[],
): boolean {
  const declaration = importsOf(program).find(
    (candidate) =>
      candidate.source.value === specifier &&
      candidate.specifiers.some((entry) => entry.type === "ImportSpecifier") &&
      (candidate.importKind !== "type" || names.every((entry) => entry.type)),
  );
  const last = declaration?.specifiers.at(-1);
  if (declaration === undefined || last === undefined) return false;
  const typeOnly = declaration.importKind === "type";
  const text = names
    .map((entry) => (entry.type && !typeOnly ? `type ${entry.name}` : entry.name))
    .join(", ");
  edit.appendLeft(last.end, `, ${text}`);
  return true;
}

/** The names a module imports by name from `specifier` (as their local names). */
function namedImportsFrom(program: Program, specifier: string): Set<string> {
  const names = new Set<string>();
  for (const declaration of importsOf(program)) {
    if (declaration.source.value !== specifier) continue;
    for (const entry of declaration.specifiers) {
      if (entry.type === "ImportSpecifier") names.add(entry.local.name);
    }
  }
  return names;
}

/** Named imports to add: the module, and each name with whether it is a type. */
export interface NamedRequest {
  readonly specifier: string;
  readonly names: readonly { readonly name: string; readonly type: boolean }[];
}

/**
 * Insert imports after the module's last import (or its directives, or at the top). Named imports
 * of a module the file imports already join that import.
 *
 * @param edit - The file's edits.
 * @param program - The module.
 * @param requests - The imports to add: `defaults` and `named` ones, and `at`, where they go when
 *   the module keeps no import (where its removed imports were).
 */
export function addImports(
  edit: MagicString,
  program: Program,
  requests: {
    readonly defaults: readonly ImportRequest[];
    readonly named: readonly NamedRequest[];
    readonly at?: number | undefined;
  },
): void {
  const { defaults, named, at } = requests;
  const lines: string[] = [];
  for (const wanted of named) {
    const have = namedImportsFrom(program, wanted.specifier);
    const request = { ...wanted, names: wanted.names.filter((entry) => !have.has(entry.name)) };
    if (request.names.length === 0 || mergeNamed(edit, program, request.specifier, request.names)) {
      continue;
    }
    const typeOnly = request.names.every((entry) => entry.type);
    lines.push(
      importText({
        specifier: request.specifier,
        names: request.names.map((entry) =>
          entry.type && !typeOnly ? `type ${entry.name}` : entry.name,
        ),
        typeOnly,
      }),
    );
  }
  lines.push(...defaults.map((request) => importText(request)));
  if (lines.length === 0) return;
  const anchor =
    importsOf(program).at(-1) ??
    program.body.findLast(
      (statement) => statement.type === "ExpressionStatement" && statement.directive != null,
    );
  // A byte-order mark stays the file's first character.
  const top = edit.original.startsWith("\uFEFF") ? 1 : 0;
  if (anchor === undefined && at !== undefined) edit.appendLeft(at, `${lines.join("\n")}\n`);
  else if (anchor === undefined) edit.prependLeft(top, `${lines.join("\n")}\n\n`);
  else edit.appendLeft(anchor.end, `\n${lines.join("\n")}`);
}

const SCRIPT_RE = /\.[cm]?[jt]sx?$/u;
const SPECIFIER_RE = /(?:from|import)\s*\(?\s*["']([^"'\s,()]+)["']/gu;

/** A module specifier a file imports, and where. */
export interface ImportedSpecifier {
  readonly specifier: string;
  readonly start: number;
}

/** The node that holds the specifier of `node`, when it imports a module. */
function specifierNode(node: Node): Node | null | undefined {
  if (node.type === "TSExternalModuleReference") return node.expression;
  if (node.type === "CallExpression") {
    const { callee } = node;
    const required =
      callee.type === "MemberExpression" && !callee.computed && callee.property.name === "resolve"
        ? callee.object
        : callee;
    return required.type === "Identifier" && required.name === "require"
      ? node.arguments[0]
      : undefined;
  }
  return node.type === "ImportDeclaration" ||
    node.type === "ExportAllDeclaration" ||
    node.type === "ExportNamedDeclaration" ||
    node.type === "ImportExpression" ||
    node.type === "TSImportType"
    ? node.source
    : undefined;
}

/**
 * The modules a file imports: its import and re-export declarations, `import("x")` and `require("x")`
 * of a literal, and `import("x")` types. Code in a comment or a string imports nothing. A file that is no script (a
 * `.vue` component) or does not parse is read as text, which may name more than it imports.
 *
 * @param file - The file, for the dialect.
 * @param code - Its source.
 * @returns The specifiers, in source order.
 */
export function importedSpecifiers(file: string, code: string): ImportedSpecifier[] {
  if (file.endsWith(".json") || !/\b(?:import|from|require)\b/u.test(code)) return [];
  const { program, ok } = SCRIPT_RE.test(file)
    ? parse(file, code)
    : { program: undefined, ok: false };
  if (program === undefined || !ok) {
    return [...code.matchAll(SPECIFIER_RE)].map((match) => ({
      specifier: match[1] ?? "",
      start: match.index,
    }));
  }
  const found: ImportedSpecifier[] = [];
  walk(program, (node) => {
    const specifier = staticString(specifierNode(node));
    if (specifier !== undefined) found.push({ specifier, start: node.start });
    return undefined;
  });
  return found;
}
