import { MagicString } from "magic-string";
import type { Expression, Node, ObjectExpression, Program } from "oxc-parser";
import { keyName, parse, staticString, unwrap } from "./ast.js";
import { removeListItem } from "./edit.js";
import { JsonEdit } from "./json-edit.js";
import { REMOVED_CONFIG_KEYS } from "./project.js";

/** What to change in a project's config. */
export interface ConfigChanges {
  /** Positions of `catalogs` entries to drop (another package's catalogs, imported now). */
  readonly dropEntries: ReadonlySet<number>;
  /** Catalog patterns to rename (a JSON pattern whose files became `.ts` modules). */
  readonly renamePatterns: ReadonlyMap<string, string>;
  /** `ignoreUnused` patterns to rename (a mounted name's keys are its package's ids now). */
  readonly renameIgnored?: ReadonlyMap<string, string> | undefined;
}

/** The `ignoreUnused` strings of a config object whose text `changes` renames. */
function renamedIgnores(
  object: ObjectExpression,
  changes: ConfigChanges,
): { readonly node: Node; readonly text: string }[] {
  const renames = changes.renameIgnored;
  if (renames === undefined || renames.size === 0) return [];
  const property = object.properties.find(
    (entry) => entry.type === "Property" && keyName(entry.key) === "ignoreUnused",
  );
  if (property?.type !== "Property" || property.value.type !== "ArrayExpression") return [];
  return property.value.elements.flatMap((element) => {
    const text = element === null ? undefined : staticString(element);
    const next = text === undefined ? undefined : renames.get(text);
    return element === null || next === undefined ? [] : [{ node: element, text: next }];
  });
}

const ENTRY_KEYS = new Set(["mount", "namespaces"]);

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

/** The non-computed property `name` of an object literal. */
function propertyOf(object: ObjectExpression, name: string) {
  for (const property of object.properties) {
    if (property.type === "Property" && !property.computed && keyName(property.key) === name) {
      return property;
    }
  }
  return undefined;
}

/** Positions of the properties of `object` named in `names`. */
function positionsOf(object: ObjectExpression, names: ReadonlySet<string>): Set<number> {
  const found = new Set<number>();
  for (const [index, property] of object.properties.entries()) {
    if (property.type !== "Property" || property.computed) continue;
    const name = keyName(property.key);
    if (name !== undefined && names.has(name)) found.add(index);
  }
  return found;
}

/** A pattern string of `catalogs` (`"a/{locale}.json"`, `{ pattern: "…" }`), with its node. */
function patternNode(entry: Node | null): Node | undefined {
  if (entry == null) return undefined;
  if (staticString(entry) !== undefined) return entry;
  if (entry.type !== "ObjectExpression") return undefined;
  const property = propertyOf(entry, "pattern");
  return property !== undefined && staticString(property.value) !== undefined
    ? property.value
    : undefined;
}

/** The `catalogs` value (an array, or one pattern), with its patterns to rename. */
function catalogsOf(object: ObjectExpression) {
  const property = propertyOf(object, "catalogs");
  const value = property === undefined ? undefined : unwrap(property.value);
  if (value === undefined) return undefined;
  const entries = value.type === "ArrayExpression" ? value.elements : [value];
  return { value, entries };
}

/** Rename the patterns `changes` names, in their quotes. */
function renamePatterns(
  entries: readonly (Node | null)[],
  changes: ConfigChanges,
  rename: (node: Node, text: string) => void,
): void {
  for (const entry of entries) {
    const node = patternNode(entry);
    const text = node === undefined ? undefined : staticString(node);
    const next = text === undefined ? undefined : changes.renamePatterns.get(text);
    if (node !== undefined && next !== undefined) rename(node, next);
  }
}

/** A string literal as written again, in the same quote. */
function quotedLike(code: string, node: Node, text: string): string {
  const quote = code[node.start] === "'" ? "'" : '"';
  return quote === '"' ? JSON.stringify(text) : `'${text.replaceAll("'", "\\'")}'`;
}

/**
 * Edit a TypeScript or JavaScript config: the keys 0.4 removed go, `catalogs` entries of other
 * packages go, `mount`/`namespaces` go from the rest, and JSON patterns become `.ts`.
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
  for (const index of positionsOf(object, new Set(REMOVED_CONFIG_KEYS))) {
    removeListItem(edit, code, object.properties, index);
  }
  const catalogs = catalogsOf(object);
  if (catalogs !== undefined) {
    const { value, entries } = catalogs;
    const list = entries.filter((entry) => entry !== null);
    for (const [index, entry] of entries.entries()) {
      if (value.type !== "ArrayExpression") break;
      if (changes.dropEntries.has(index)) {
        removeListItem(
          edit,
          code,
          list,
          list.findIndex((item) => item === entry),
        );
      } else if (entry?.type === "ObjectExpression") {
        for (const at of positionsOf(entry, ENTRY_KEYS)) {
          removeListItem(edit, code, entry.properties, at);
        }
      }
    }
    renamePatterns(
      entries.filter((_, index) => !changes.dropEntries.has(index)),
      changes,
      (node, text) => {
        edit.overwrite(node.start, node.end, quotedLike(code, node, text));
      },
    );
  }
  for (const { node, text } of renamedIgnores(object, changes)) {
    edit.overwrite(node.start, node.end, quotedLike(code, node, text));
  }
  return { content: edit.toString() };
}

/**
 * Edit a JSON config in place, as {@link editModuleConfig} does a module: only the members that
 * change are touched, the rest of the file (indent, key order, line endings) stays as written.
 *
 * @param code - The file's text.
 * @param changes - What to change in `catalogs`.
 * @returns The new text, and what could not be done.
 */
export function editJsonConfig(
  code: string,
  changes: ConfigChanges,
): { readonly content: string; readonly problem?: string | undefined } {
  const json = JsonEdit.of(code);
  const object = json.root;
  if (object === undefined) return { content: code, problem: "it is not a JSON object" };
  json.removeItems(object.properties, positionsOf(object, new Set(REMOVED_CONFIG_KEYS)));
  const catalogs = catalogsOf(object);
  if (catalogs !== undefined) {
    const { value, entries } = catalogs;
    if (value.type === "ArrayExpression") {
      const list = entries.filter((entry) => entry !== null);
      json.removeItems(list, changes.dropEntries);
      for (const [index, entry] of list.entries()) {
        if (changes.dropEntries.has(index) || entry.type !== "ObjectExpression") continue;
        json.removeItems(entry.properties, positionsOf(entry, ENTRY_KEYS));
      }
    }
    renamePatterns(
      entries.filter((_, index) => !changes.dropEntries.has(index)),
      changes,
      (node, text) => {
        json.replace(node, text);
      },
    );
  }
  for (const { node, text } of renamedIgnores(object, changes)) json.replace(node, text);
  return { content: json.changed ? json.toString() : code };
}
