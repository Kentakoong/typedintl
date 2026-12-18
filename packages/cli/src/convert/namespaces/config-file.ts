import { isArr, isObj } from "@typedintl/shared";
import { MagicString } from "magic-string";
import type { ArrayExpression, Expression, Node, ObjectExpression, Program } from "oxc-parser";
import { keyName, parse, unwrap } from "./ast.js";
import { removeListItem } from "./edit.js";
import { REMOVED_CONFIG_KEYS } from "./project.js";

/** What to change in a project's config. */
export interface ConfigChanges {
  /** Positions of `catalogs` entries to drop (another package's catalogs, imported now). */
  readonly dropEntries: ReadonlySet<number>;
  /** `{ pattern }` entries to add (default-locale JSON catalogs that became `.ts`). */
  readonly addPatterns: readonly string[];
}

const ENTRY_KEYS = new Set(["mount", "namespaces"]);
const INDENT_RE = /^[ \t]*/u;

/** The object literal a config module default-exports, if it is one. */
function exportedObject(program: Program): ObjectExpression | undefined {
  const statement = program.body.find((entry) => entry.type === "ExportDefaultDeclaration");
  const declaration = statement?.declaration;
  if (declaration === undefined || !isExpression(declaration)) return undefined;
  let value = unwrap(declaration);
  if (value.type === "Identifier") {
    const name = value.name;
    const init = constInit(program, name);
    if (init === undefined) return undefined;
    value = unwrap(init);
  }
  if (value.type === "CallExpression") {
    const argument = value.arguments[0];
    if (argument === undefined || argument.type === "SpreadElement") return undefined;
    value = unwrap(argument);
  }
  return value.type === "ObjectExpression" ? value : undefined;
}

const isExpression = (node: Node): node is Expression =>
  !node.type.endsWith("Declaration") && node.type !== "TSInterfaceDeclaration";

/** The initializer of a top-level `const name = …`. */
function constInit(program: Program, name: string): Expression | undefined {
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type !== "VariableDeclaration") continue;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type === "Identifier" && declarator.id.name === name) {
        return declarator.init ?? undefined;
      }
    }
  }
  return undefined;
}

/** The non-computed property `name` of an object literal, with its position. */
function propertyOf(object: ObjectExpression, name: string) {
  const index = object.properties.findIndex(
    (property) =>
      property.type === "Property" && !property.computed && keyName(property.key) === name,
  );
  const property = object.properties[index];
  return property?.type === "Property" ? { property, index } : undefined;
}

/** Remove the properties of `object` named in `names`. */
function removeProperties(
  edit: MagicString,
  code: string,
  object: ObjectExpression,
  names: ReadonlySet<string>,
): void {
  for (const [index, property] of object.properties.entries()) {
    if (property.type !== "Property" || property.computed) continue;
    const name = keyName(property.key);
    if (name !== undefined && names.has(name)) removeListItem(edit, code, object.properties, index);
  }
}

/** The `catalogs` entries as written, `{ pattern }` objects, one per line when the list is. */
function addEntries(
  edit: MagicString,
  list: ArrayExpression,
  kept: readonly (Node | null)[],
  patterns: readonly string[],
): void {
  const code = edit.original;
  const last = kept.at(-1);
  const entries = patterns.map((pattern) => `{ pattern: ${JSON.stringify(pattern)} }`);
  if (last == null) {
    edit.overwrite(list.start, list.end, `[${entries.join(", ")}]`);
    return;
  }
  const lineStart = code.lastIndexOf("\n", last.start - 1) + 1;
  const multiline = code.slice(list.start, list.end).includes("\n");
  const indent = INDENT_RE.exec(code.slice(lineStart))?.[0] ?? "";
  const separator = multiline ? `,\n${indent}` : ", ";
  edit.appendLeft(last.end, `${separator}${entries.join(separator)}`);
}

/** Edit `catalogs`: drop entries, strip `mount`/`namespaces`, add patterns. */
function editCatalogs(
  edit: MagicString,
  code: string,
  object: ObjectExpression,
  changes: ConfigChanges,
): string | undefined {
  const found = propertyOf(object, "catalogs");
  const value = found === undefined ? undefined : unwrap(found.property.value);
  if (value?.type === "ArrayExpression") {
    for (const [index, element] of value.elements.entries()) {
      if (element?.type !== "ObjectExpression") continue;
      if (changes.dropEntries.has(index)) {
        removeListItem(
          edit,
          code,
          value.elements.filter((entry) => entry !== null),
          index,
        );
      } else {
        removeProperties(edit, code, element, ENTRY_KEYS);
      }
    }
    const kept = value.elements.filter(
      (element, index) => element !== null && !changes.dropEntries.has(index),
    );
    if (changes.addPatterns.length > 0) addEntries(edit, value, kept, changes.addPatterns);
    return undefined;
  }
  if (changes.addPatterns.length === 0) return undefined;
  if (value?.type === "Literal" && typeof value.value === "string") {
    const entries = [value.value, ...changes.addPatterns].map(
      (pattern) => `{ pattern: ${JSON.stringify(pattern)} }`,
    );
    edit.overwrite(value.start, value.end, `[${entries.join(", ")}]`);
    return undefined;
  }
  return `add ${changes.addPatterns.map((pattern) => `{ pattern: "${pattern}" }`).join(", ")} to its catalogs`;
}

/**
 * Edit a TypeScript or JavaScript config: the keys 0.4 removed go, and `catalogs` changes.
 *
 * @param file - The config file.
 * @param code - Its source.
 * @param changes - What to change in `catalogs`.
 * @returns The new source, and what could not be done.
 */
export function editModuleConfig(
  file: string,
  code: string,
  changes: ConfigChanges,
): { readonly content: string; readonly problem?: string | undefined } {
  const { program, ok } = parse(file, code);
  const object = ok ? exportedObject(program) : undefined;
  if (object === undefined) {
    return {
      content: code,
      problem: "its default export is not an object literal the codemod can edit",
    };
  }
  const edit = new MagicString(code);
  removeProperties(edit, code, object, new Set(REMOVED_CONFIG_KEYS));
  const problem = editCatalogs(edit, code, object, changes);
  return { content: edit.toString(), problem };
}

/**
 * Edit a JSON config: the keys 0.4 removed go, and `catalogs` changes.
 *
 * @param code - The file's text.
 * @param changes - What to change in `catalogs`.
 * @returns The new text, and what could not be done.
 */
export function editJsonConfig(
  code: string,
  changes: ConfigChanges,
): { readonly content: string; readonly problem?: string | undefined } {
  const parsed: unknown = JSON.parse(code.startsWith("\uFEFF") ? code.slice(1) : code);
  if (!isObj(parsed)) return { content: code };
  const config: Record<string, unknown> = { ...parsed };
  for (const key of REMOVED_CONFIG_KEYS) delete config[key];
  const catalogs = config["catalogs"];
  let problem: string | undefined;
  if (isArr(catalogs)) {
    config["catalogs"] = [
      ...catalogs
        .filter((_, index) => !changes.dropEntries.has(index))
        .map((entry) => (isObj(entry) ? { pattern: entry["pattern"] } : entry)),
      ...changes.addPatterns.map((pattern) => ({ pattern })),
    ];
  } else if (typeof catalogs === "string" && changes.addPatterns.length > 0) {
    config["catalogs"] = [catalogs, ...changes.addPatterns].map((pattern) => ({ pattern }));
  } else if (changes.addPatterns.length > 0) {
    problem = `add ${changes.addPatterns.map((pattern) => `{ "pattern": "${pattern}" }`).join(", ")} to its catalogs`;
  }
  if (JSON.stringify(config) === JSON.stringify(parsed)) return { content: code, problem };
  const indent = /\n([ \t]+)"/u.exec(code)?.[1] ?? "  ";
  return { content: `${JSON.stringify(config, null, indent)}\n`, problem };
}
