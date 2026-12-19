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
  /** Export name → what it re-exports. Barrels may name each other. */
  | { readonly kind: "barrel"; readonly exports: ReadonlyMap<string, Named> };

/** A local name, and what it is bound to. */
type Bound = readonly [string, Named];

/** What the name at `parents` reads of `named`, unless it goes where a namespace does. */
function readOf(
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
  const found = named.exports.get(member ?? "");
  return found === undefined
    ? undefined
    : readOf(`${name}.${member}`, found, parents.slice(0, -1), hooks);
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

/**
 * Whether a name is a property's, what a `const` declares, or a re-export (`export { en }`,
 * `export default en`), which is read where it is imported.
 */
const readsNothing = (node: Node, parent: Node | undefined): boolean =>
  isPropertyName(node, parent) ||
  parent?.type === "ExportSpecifier" ||
  parent?.type === "ExportDefaultDeclaration" ||
  (parent?.type === "VariableDeclarator" && parent.id === node);

/** The uses of a bound name that are no namespace use; a `const` that only renames it is followed. */
function usesOf(program: Program, [name, named]: Bound, hooks: ReadonlySet<string>): DataUse[] {
  const uses: DataUse[] = [];
  const aliases: string[] = [];
  walk(program, (node, parents) => {
    if (node.type === "ImportDeclaration") return false;
    if (node.type !== "Identifier" || node.name !== name) return undefined;
    const parent = parents.at(-1);
    if (readsNothing(node, parent) || isShadowed(parents, name)) return undefined;
    const alias = aliasOf(node, parents);
    const use = alias === undefined ? readOf(name, named, parents, hooks) : undefined;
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
    const found = named.exports.get(imported ?? "");
    return found === undefined ? [] : [[local, found]];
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

/** A statement that re-exports main-language files, or barrels of some. */
export interface Reexport {
  readonly at: number;
  /** Export name → what it is. */
  readonly names: ReadonlyMap<string, Named>;
}

/** The names at the top of a module bound to a main-language file or a barrel, a `const` too. */
function topNames(
  program: Program,
  namedBy: (specifier: string) => Named | undefined,
): Map<string, Named> {
  const bound = new Map<string, Named>();
  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration") {
      const named = namedBy(statement.source.value);
      if (named === undefined) continue;
      for (const [local, what] of boundBy(statement, named)) bound.set(local, what);
    } else if (statement.type === "VariableDeclaration") {
      for (const { id, init } of statement.declarations) {
        const what = init?.type === "Identifier" ? bound.get(init.name) : undefined;
        if (what !== undefined && id.type === "Identifier") bound.set(id.name, what);
      }
    }
  }
  return bound;
}

/**
 * The statements of a module that re-export main-language files, in every form: `export … from`, or
 * an import exported by name or as the default.
 *
 * @param file - The module.
 * @param code - Its source.
 * @param namedBy - What a specifier of it names.
 * @returns Each with the names it gives them; none for a module that does not parse.
 */
export function reexportsOf(
  file: string,
  code: string,
  namedBy: (specifier: string) => Named | undefined,
): Reexport[] {
  const { program, ok } = parse(file, code);
  if (!ok) return [];
  const local = topNames(program, namedBy);
  /** What a statement exports, by name: of the module it names, or of this one. */
  const namesOf = (
    statement: Program["body"][number],
  ): (readonly [string, Named | undefined])[] => {
    if (statement.type === "ExportDefaultDeclaration") {
      const { declaration } = statement;
      return declaration.type === "Identifier" ? [["default", local.get(declaration.name)]] : [];
    }
    const isAll = statement.type === "ExportAllDeclaration";
    if (!isAll && statement.type !== "ExportNamedDeclaration") return [];
    const from = statement.source == null ? undefined : namedBy(statement.source.value);
    if (isAll && statement.exported != null) return [[keyName(statement.exported) ?? "", from]];
    const exports =
      from?.kind === "main" ? new Map<string, Named>([["default", from]]) : from?.exports;
    if (isAll) return [...(exports ?? [])].filter(([name]) => name !== "default");
    const source = statement.source == null ? local : exports;
    return statement.specifiers.map((specifier) => [
      keyName(specifier.exported) ?? "",
      source?.get(keyName(specifier.local) ?? ""),
    ]);
  };
  return program.body.flatMap((statement) => {
    const names = new Map<string, Named>();
    for (const [name, named] of namesOf(statement)) if (named !== undefined) names.set(name, named);
    return names.size === 0 ? [] : [{ at: statement.start, names }];
  });
}

/** The main-language files behind some names, through barrels that may name each other. */
export function mainsOf(names: ReadonlyMap<string, Named>): Set<string> {
  const mains = new Set<string>();
  const seen = new Set<ReadonlyMap<string, Named>>();
  const queue = [names];
  for (const exports of queue) {
    if (seen.has(exports)) continue;
    seen.add(exports);
    for (const named of exports.values()) {
      if (named.kind === "main") mains.add(named.target);
      else queue.push(named.exports);
    }
  }
  return mains;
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
