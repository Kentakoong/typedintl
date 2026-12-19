import type { ImportDeclaration, Node, Program } from "oxc-parser";
import { hookAliases } from "./arguments.js";
import { calleeName, keyName, parse, walk } from "./ast.js";
import { importedSpecifiers, importsOf, isPropertyName } from "./imports.js";

/** Calls that take a namespace, beside the app's translation hooks. */
const TAKES_NAMESPACE = new Set([
  "useTranslations",
  "getTranslations",
  "scope",
  "loadNamespace",
  "preload",
  "preloadNamespaces",
  "isLoaded",
  "isNamespace",
  "createNamespaceSet",
  "formErrors",
  "bindErrors",
  "defaultWords",
  "bundledWords",
  "withRouteWords",
  "createTranslationMock",
  "createTypedTranslationMock",
  "createUseTranslationsMock",
]);
/** Options that take one (`{ namespaces: [checkout] }`). */
const NAMESPACE_OPTIONS = new Set(["namespace", "namespaces"]);
/** Types that read a namespace's words (`TranslationOf<typeof checkout>`). */
const TAKES_NAMESPACE_TYPE = new Set(["TranslationOf", "LocaleShape", "WordsOf", "WordsOrCatalog"]);
/** What a value passes through unchanged. */
const PASSES_ON = new Set([
  "ArrayExpression",
  "ObjectExpression",
  "Property",
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "ConditionalExpression",
  "LogicalExpression",
]);

/** Whether `node`, below `parents`, is where a namespace goes: a hook's argument, `TranslationOf`. */
function isNamespaceUse(parents: readonly Node[], hooks: ReadonlySet<string>): boolean {
  for (const parent of parents.toReversed()) {
    if (parent.type === "Property" && NAMESPACE_OPTIONS.has(keyName(parent.key) ?? "")) return true;
    if (PASSES_ON.has(parent.type)) continue;
    if (parent.type === "CallExpression") {
      const name = calleeName(parent.callee) ?? "";
      return TAKES_NAMESPACE.has(name) || hooks.has(name);
    }
    if (parent.type === "TSTypeQuery" || parent.type === "TSTypeParameterInstantiation") continue;
    if (parent.type !== "TSTypeReference") return false;
    const { typeName } = parent;
    // `TranslationOf`, or `core.TranslationOf`.
    const last = typeName.type === "TSQualifiedName" ? typeName.right : typeName;
    const name = last.type === "Identifier" ? last.name : "";
    return TAKES_NAMESPACE_TYPE.has(name);
  }
  return false;
}

const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);

/** The names a pattern or a declaration binds. */
function binds(node: Node | null | undefined, name: string): boolean {
  if (node == null) return false;
  let found = false;
  walk(node, (inner, parents) => {
    if (inner.type === "TSTypeAnnotation") return false;
    if (inner.type === "Identifier" && inner.name === name) {
      found ||= !isPropertyName(inner, parents.at(-1));
    }
    return !found;
  });
  return found;
}

/** Whether a function or a block around a use declares its own `name`. */
function isShadowed(parents: readonly Node[], name: string): boolean {
  return parents.some((parent) => {
    if (FUNCTIONS.has(parent.type) && "params" in parent) {
      const { params } = parent;
      return (Array.isArray(params) ? params : []).some((param) => binds(param, name));
    }
    if (parent.type !== "BlockStatement") return false;
    return parent.body.some(
      (statement) =>
        statement.type === "VariableDeclaration" &&
        statement.declarations.some((declaration) => binds(declaration.id, name)),
    );
  });
}

/** A use of a main-language file's words that its namespace does not serve. */
export interface DataUse {
  readonly at: number;
  /** The expression read (`en`, `all.checkout`); `undefined` for an import without a name. */
  readonly name: string | undefined;
  readonly type: boolean;
  /** The file it was imported as. */
  readonly target: string;
}

/** What a specifier names: a main-language file, or a barrel of some. */
export type Named =
  | { readonly kind: "main"; readonly target: string }
  /** Export name → the main-language file it re-exports. */
  | { readonly kind: "barrel"; readonly exports: ReadonlyMap<string, string> };

/** A local name, and what it is bound to. */
type Bound = readonly [string, Named];

/** What the name at `parents` reads of `named`, unless it goes where a namespace does. */
function useOf(
  name: string,
  named: Named,
  parents: readonly Node[],
  hooks: ReadonlySet<string>,
): Omit<DataUse, "at"> | undefined {
  const parent = parents.at(-1);
  if (named.kind === "main") {
    const type = parent?.type === "TSTypeQuery";
    return isNamespaceUse(parents, hooks) ? undefined : { name, type, target: named.target };
  }
  // `all.checkout`: the namespace a barrel re-exports. The barrel's own names are as they were.
  const isRead = parent?.type === "MemberExpression";
  const isNamed = isRead && (!parent.computed || parent.property.type === "Literal");
  const member = isNamed ? keyName(parent.property) : undefined;
  const target = named.exports.get(member ?? "");
  if (target === undefined || isNamespaceUse(parents.slice(0, -1), hooks)) return undefined;
  return { name: `${name}.${member}`, type: false, target };
}

/** The name a `const` at the top of the module gives `node`, its value: an alias of it. */
function aliasOf(node: Node, parents: readonly Node[]): string | undefined {
  const parent = parents.at(-1);
  if (parent?.type !== "VariableDeclarator" || parent.init !== node || parents.length !== 3) {
    return undefined;
  }
  const { id } = parent;
  return id.type === "Identifier" && id.typeAnnotation == null ? id.name : undefined;
}

/** The uses of a bound name that are no namespace use; a `const` that only renames it is followed. */
function usesOf(program: Program, [name, named]: Bound, hooks: ReadonlySet<string>): DataUse[] {
  const uses: DataUse[] = [];
  const aliases: string[] = [];
  walk(program, (node, parents) => {
    if (node.type === "ImportDeclaration") return false;
    if (node.type !== "Identifier" || node.name !== name) return undefined;
    const parent = parents.at(-1);
    if (parent?.type === "VariableDeclarator" && parent.id === node) return undefined;
    if (isPropertyName(node, parent) || isShadowed(parents, name)) return undefined;
    const alias = aliasOf(node, parents);
    const use = alias === undefined ? useOf(name, named, parents, hooks) : undefined;
    if (alias !== undefined && alias !== name) aliases.push(alias);
    if (use !== undefined) uses.push({ at: node.start, ...use });
    return undefined;
  });
  return [...uses, ...aliases.flatMap((alias) => usesOf(program, [alias, named], hooks))];
}

/** The local names a declaration binds to a main-language file, or to a barrel of some. */
function boundBy(declaration: ImportDeclaration, named: Named): Bound[] {
  return declaration.specifiers.flatMap((specifier): Bound[] => {
    const local = specifier.local.name;
    if (specifier.type === "ImportNamespaceSpecifier") return [[local, named]];
    const imported =
      specifier.type === "ImportDefaultSpecifier" ? "default" : keyName(specifier.imported);
    if (named.kind === "main") return imported === "default" ? [[local, named]] : [];
    const target = named.exports.get(imported ?? "");
    return target === undefined ? [] : [[local, { kind: "main", target }]];
  });
}

/**
 * What a file reads of the main-language files it imports that their namespaces do not give.
 *
 * @param file - The file.
 * @param code - Its source.
 * @param hooks - The app's translation hooks.
 * @param namedBy - What a specifier of it names.
 * @returns The uses, in no order.
 */
export function dataUses(
  file: string,
  code: string,
  hooks: ReadonlySet<string>,
  namedBy: (specifier: string) => Named | undefined,
): DataUse[] {
  const sites = importedSpecifiers(file, code).flatMap(({ specifier, start }) => {
    const named = namedBy(specifier);
    return named === undefined ? [] : [{ start, named }];
  });
  if (sites.length === 0) return [];
  const { program, ok } = parse(file, code);
  const called = new Set([...hooks, ...hookAliases(program, hooks)]);
  const statements = new Map((ok ? program.body : []).map((node) => [node.start, node]));
  return sites.flatMap(({ start, named }) => {
    const statement = statements.get(start);
    if (statement?.type === "ImportDeclaration") {
      return boundBy(statement, named).flatMap((bound) => usesOf(program, bound, called));
    }
    // A re-export is read where it is imported.
    if (named.kind === "barrel" || statement?.type.startsWith("Export") === true) return [];
    // `import("…")`, `require("…")`, or a component's script.
    return [{ at: start, name: undefined, type: false, target: named.target }];
  });
}

/**
 * The main-language files a module re-exports, by the name it gives each.
 *
 * @param file - The module.
 * @param code - Its source.
 * @param namedBy - What a specifier of it names.
 * @returns Export name → file; empty for a module that re-exports none.
 */
export function reexportedMains(
  file: string,
  code: string,
  namedBy: (specifier: string) => Named | undefined,
): Map<string, string> {
  const found = new Map<string, string>();
  for (const statement of parse(file, code).program.body) {
    const isAll = statement.type === "ExportAllDeclaration";
    if (!isAll && statement.type !== "ExportNamedDeclaration") continue;
    const named = statement.source == null ? undefined : namedBy(statement.source.value);
    if (named === undefined) continue;
    const exports = named.kind === "main" ? new Map([["default", named.target]]) : named.exports;
    if (isAll) {
      if (statement.exported != null) continue;
      for (const [name, target] of exports) if (name !== "default") found.set(name, target);
      continue;
    }
    for (const { local, exported } of statement.specifiers) {
      const target = exports.get(keyName(local) ?? "");
      const name = keyName(exported);
      if (target !== undefined && name !== undefined) found.set(name, target);
    }
  }
  return found;
}

/**
 * Whether a file imports `name` by name from `specifier`.
 *
 * @param file - The file.
 * @param code - Its source.
 * @param specifier - The module.
 * @param name - The export.
 * @returns `true` when one of its import declarations does.
 */
export const importsName = (file: string, code: string, specifier: string, name: string): boolean =>
  importsOf(parse(file, code).program).some(
    (declaration) =>
      declaration.source.value === specifier &&
      declaration.specifiers.some(
        (entry) => entry.type === "ImportSpecifier" && keyName(entry.imported) === name,
      ),
  );
