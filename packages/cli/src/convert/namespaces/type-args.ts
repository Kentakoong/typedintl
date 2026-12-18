import type { CallExpression, Node } from "oxc-parser";
import { importsOf, resolveRelative } from "./imports.js";
import type { NamespaceModule } from "./project.js";
import type { SourceFile } from "./source-file.js";

const CORE = "@typedintl/core";

/** A dotted path into the catalog a type names, and the module it starts in when it is one. */
interface TypePath {
  readonly path: string;
  /** Already a namespace's words: nothing to do. */
  readonly done?: boolean | undefined;
  readonly module?: NamespaceModule | undefined;
}

/** The segments of `a.b.c` in a type query (`typeof a.b.c`), root first. */
function querySegments(node: Node): string[] | undefined {
  if (node.type === "Identifier") return [node.name];
  if (node.type !== "TSQualifiedName") return undefined;
  const left = querySegments(node.left);
  return left === undefined ? undefined : [...left, node.right.name];
}

/** The catalog module a value import named `root` comes from, if it does. */
function importedModule(source: SourceFile, root: string): NamespaceModule | undefined {
  for (const declaration of importsOf(source.program)) {
    const local = declaration.specifiers.find((specifier) => specifier.local.name === root);
    if (local === undefined || local.type === "ImportNamespaceSpecifier") continue;
    const file = resolveRelative(source.file, declaration.source.value);
    if (file === undefined) return undefined;
    return [...source.context.names.values()].find(
      (module) => module.target === file || module.files.get(module.owner.defaultLocale) === file,
    );
  }
  return undefined;
}

/** The string of a literal type (`"a.b"`). */
function literalType(node: Node | undefined): string | undefined {
  if (node?.type !== "TSLiteralType") return undefined;
  const { literal } = node;
  return literal.type === "Literal" && typeof literal.value === "string"
    ? literal.value
    : undefined;
}

/** `LookupPath<Catalog, "a.b">`, or `LookupPath<WordsOf<typeof checkout>, "payment">` (done). */
function lookupPath(node: Node): TypePath | undefined {
  if (node.type !== "TSTypeReference" || node.typeName.type !== "Identifier") return undefined;
  if (node.typeName.name !== "LookupPath") return undefined;
  const [root, key] = node.typeArguments?.params ?? [];
  // Written by the codemod already.
  if (
    root?.type === "TSTypeReference" &&
    root.typeName.type === "Identifier" &&
    root.typeName.name === "WordsOf"
  ) {
    return { path: "", done: true };
  }
  const path = literalType(key);
  return path === undefined ? undefined : { path };
}

/**
 * The catalog path a `formErrors` type argument names: `typeof en.signup`, `LookupPath<Catalog,
 * "a.b">`, `Catalog["a"]["b"]`, or `typeof signup.form` where `signup` is a catalog import.
 */
function typePath(source: SourceFile, node: Node): TypePath | undefined {
  if (node.type === "TSTypeQuery") {
    const segments = querySegments(node.exprName);
    if (segments === undefined) return undefined;
    const [root = "", ...rest] = segments;
    return { path: rest.join("."), module: importedModule(source, root) };
  }
  if (node.type !== "TSIndexedAccessType") return lookupPath(node);
  const key = literalType(node.indexType);
  if (key === undefined) return undefined;
  if (node.objectType.type !== "TSIndexedAccessType") return { path: key };
  const inner = typePath(source, node.objectType);
  return inner === undefined ? undefined : { ...inner, path: `${inner.path}.${key}` };
}

/**
 * `formErrors<typeof en.signup>()` → `formErrors(signup)`; a subtree keeps a type argument:
 * `formErrors<LookupPath<WordsOf<typeof checkout>, "payment">>()`.
 *
 * @param source - The file.
 * @param call - The `formErrors` call.
 */
export function formErrorsCall(source: SourceFile, call: CallExpression): void {
  const typeArguments = call.typeArguments;
  const argument = typeArguments?.params[0];
  if (typeArguments == null || argument === undefined || call.arguments.length > 0) return;
  const named = typePath(source, argument);
  if (named === undefined) {
    source.report(
      call,
      "formErrors(): its type argument names no catalog path the codemod reads; pass the namespace's import",
    );
    return;
  }
  if (named.done === true) return;
  let module = named.module;
  let remainder = named.path;
  if (module === undefined) {
    const found = source.resolve(named.path);
    if (found.kind !== "module") {
      source.report(call, `formErrors(): "${named.path}" is not inside one catalog module`);
      return;
    }
    ({ module, remainder } = found);
  }
  if (remainder === "") {
    source.edit.overwrite(typeArguments.start, call.end, `(${source.bind(module, "value")})`);
    return;
  }
  const binding = source.bind(module, "type");
  source.need(CORE, "LookupPath", true);
  source.need(CORE, "WordsOf", true);
  source.edit.overwrite(
    argument.start,
    argument.end,
    `LookupPath<WordsOf<typeof ${binding}>, ${JSON.stringify(remainder)}>`,
  );
}
