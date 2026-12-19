import type { Node, ObjectPattern, Program, VariableDeclarator } from "oxc-parser";
import { calleeName, keyName, staticString, walk } from "./ast.js";
import { importedNames } from "./imports.js";

/** `node` without `await`, parentheses, `as`, `satisfies` and `!` around it. */
function bare(node: Node): Node {
  let current = node;
  for (;;) {
    if (current.type === "AwaitExpression") current = current.argument;
    else if (
      current.type === "ParenthesizedExpression" ||
      current.type === "TSAsExpression" ||
      current.type === "TSSatisfiesExpression" ||
      current.type === "TSNonNullExpression"
    ) {
      current = current.expression;
    } else {
      return current;
    }
  }
}

/** A namespace string an argument holds, and the node to rewrite for it. */
export interface StaticName {
  readonly name: string;
  readonly node: Node;
}

/** What a namespace argument is, as far as the codemod can read it. */
export type NamespaceArgument =
  /** A string it reads (a literal, or a `const` holding one). */
  | ({ readonly kind: "static" } & StaticName)
  /** Not a string: a namespace value already, or something it cannot tell is a string. */
  | { readonly kind: "value" }
  /** A string it cannot read (a template with `${…}`, a concatenation, a string variable). */
  | {
      readonly kind: "dynamic";
      readonly why: string;
      /** The strings it holds, when it is a conditional between two. */
      readonly names?: readonly string[] | undefined;
    };

/** The `const` declarators of a module, by name (a name declared twice is left out). */
function constsOf(program: Program): Map<string, VariableDeclarator | undefined> {
  const found = new Map<string, VariableDeclarator | undefined>();
  walk(program, (node, parents) => {
    if (node.type !== "VariableDeclarator" || node.id.type !== "Identifier") return undefined;
    const declaration = parents.at(-1);
    const constant = declaration?.type === "VariableDeclaration" && declaration.kind === "const";
    const name = node.id.name;
    found.set(name, found.has(name) || !constant ? undefined : node);
    return undefined;
  });
  return found;
}

/** Whether a type annotation says `string` (or string literals). */
function isStringType(node: Node | null | undefined): boolean {
  if (node == null) return false;
  if (node.type === "TSTypeAnnotation") return isStringType(node.typeAnnotation);
  if (node.type === "TSStringKeyword") return true;
  if (node.type === "TSLiteralType") return node.literal.type === "Literal";
  if (node.type === "TSUnionType") return node.types.every((type) => isStringType(type));
  return false;
}

/** Whether `name` is a parameter typed as a string in one of the enclosing functions. */
function isStringParameter(parents: readonly Node[], name: string): boolean {
  for (const parent of parents) {
    if (
      parent.type !== "FunctionDeclaration" &&
      parent.type !== "FunctionExpression" &&
      parent.type !== "ArrowFunctionExpression"
    ) {
      continue;
    }
    for (const param of parent.params) {
      if (param.type === "Identifier" && param.name === name && isStringType(param.typeAnnotation))
        return true;
    }
  }
  return false;
}

/** Reads namespace arguments in one module. */
export class ArgumentReader {
  private consts: Map<string, VariableDeclarator | undefined> | undefined;
  private imports: Set<string> | undefined;

  constructor(private readonly program: Program) {}

  /**
   * What a namespace argument is.
   *
   * @param node - The argument.
   * @param parents - Its ancestors (for the parameters in scope).
   * @returns How to read it.
   */
  read(node: Node, parents: readonly Node[]): NamespaceArgument {
    const text = staticString(node);
    if (text !== undefined) return { kind: "static", name: text, node };
    const value = bare(node);
    if (value.type === "TemplateLiteral") {
      return { kind: "dynamic", why: "a template literal with ${…}" };
    }
    if (value.type === "BinaryExpression" && value.operator === "+") {
      return { kind: "dynamic", why: "a string built with +" };
    }
    if (value.type === "ConditionalExpression") {
      return this.conditional(
        this.read(value.consequent, parents),
        this.read(value.alternate, parents),
      );
    }
    if (value.type === "Identifier") return this.identifier(node, value.name, parents);
    return { kind: "value" };
  }

  /** `cond ? a : b`, from what each branch is. */
  private conditional(...branches: readonly NamespaceArgument[]): NamespaceArgument {
    if (branches.every((branch) => branch.kind === "value")) return { kind: "value" };
    // A namespace is passed as its import itself (`typedintl check` follows no expression).
    const names = branches.flatMap((branch) => (branch.kind === "static" ? [branch.name] : []));
    return {
      kind: "dynamic",
      why: "a conditional (a namespace is one import, so call it once per branch)",
      names: names.length === 2 ? names : undefined,
    };
  }

  private identifier(node: Node, name: string, parents: readonly Node[]): NamespaceArgument {
    this.imports ??= importedNames(this.program);
    if (this.imports.has(name)) return { kind: "value" };
    this.consts ??= constsOf(this.program);
    const init = this.consts.get(name)?.init;
    if (init != null) {
      const text = staticString(bare(init));
      if (text !== undefined) return { kind: "static", name: text, node };
      const held = this.read(init, parents);
      if (held.kind === "dynamic") {
        return { kind: "dynamic", why: `${name}, a variable holding a string it cannot read` };
      }
      return { kind: "value" };
    }
    if (isStringParameter(parents, name)) {
      return { kind: "dynamic", why: `${name}, a string parameter` };
    }
    return { kind: "value" };
  }
}

/** Whether a translator is the root one (over the whole catalog), scoped, or not known. */
export type TranslatorOrigin = "root" | "scoped" | "unknown";

/** What `x.t`, `x.forLocale(…)`, a hook call or `.scope(…)` makes. */
function originOfValue(init: Node, hooks: ReadonlySet<string>): TranslatorOrigin {
  const value = bare(init);
  if (value.type === "MemberExpression" && !value.computed && keyName(value.property) === "t") {
    return "root";
  }
  if (value.type !== "CallExpression") return "unknown";
  const name = calleeName(value.callee);
  if (name === "scope") return "scoped";
  if (name !== undefined && hooks.has(name))
    return value.arguments.length === 0 ? "root" : "scoped";
  return "unknown";
}

/**
 * Whether the translator `object` (the object of `object.scope(…)`) is the root translator:
 * `intl.t`, `i18n.forLocale(locale).t`, `const { t } = i18n.forLocale(locale)`,
 * `useTranslations()`; or a scoped one (`useTranslations(ns)`, `t.scope(ns)`), whose `scope`
 * takes a subtree, not a namespace.
 *
 * @param program - The module.
 * @param object - The translator expression.
 * @param before - The offset of the call (the nearest declaration before it counts).
 * @param hooks - The translation hooks.
 * @returns Its origin.
 */
export function translatorOrigin(
  program: Program,
  object: Node,
  before: number,
  hooks: ReadonlySet<string>,
): TranslatorOrigin {
  const value = bare(object);
  if (value.type !== "Identifier") return originOfValue(value, hooks);
  const name = value.name;
  let origin: TranslatorOrigin = "unknown";
  let at = -1;
  walk(program, (node) => {
    if (node.type !== "VariableDeclarator" || node.start > before || node.start < at)
      return undefined;
    if (node.init == null) return undefined;
    if (node.id.type === "Identifier" && node.id.name === name) {
      origin = originOfValue(node.init, hooks);
      at = node.start;
    } else if (node.id.type === "ObjectPattern" && destructures(node.id, name) !== undefined) {
      const source = bare(node.init);
      const fromIntl =
        source.type === "Identifier" ||
        source.type === "MemberExpression" ||
        (source.type === "CallExpression" && calleeName(source.callee) === "forLocale");
      origin = destructures(node.id, name) === "t" && fromIntl ? "root" : "unknown";
      at = node.start;
    }
    return undefined;
  });
  return origin;
}

/** The key `{ key: name }` (or `{ name }`) of a pattern takes `name` from, if it takes it. */
function destructures(pattern: ObjectPattern, name: string): string | undefined {
  for (const property of pattern.properties) {
    if (property.type !== "Property" || property.value.type !== "Identifier") continue;
    if (property.value.name === name) return keyName(property.key) ?? "";
  }
  return undefined;
}

/**
 * Local names that call a translation hook in a module: the hooks it imports under another name
 * (`import { useTranslations as useT }`), and the hooks it gives another name
 * (`const { useTranslations: useT } = i18n`, `const usePage = useTranslations`).
 *
 * @param program - The module.
 * @param hooks - The hooks' names.
 * @returns The other names.
 */
export function hookAliases(program: Program, hooks: ReadonlySet<string>): Set<string> {
  const aliases = new Set<string>();
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration") continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type !== "ImportSpecifier") continue;
      const imported =
        specifier.imported.type === "Identifier"
          ? specifier.imported.name
          : specifier.imported.value;
      if (hooks.has(imported)) aliases.add(specifier.local.name);
    }
  }
  walk(program, (node) => {
    if (node.type !== "VariableDeclarator") return undefined;
    if (
      node.id.type === "Identifier" &&
      node.init?.type === "Identifier" &&
      hooks.has(node.init.name)
    ) {
      aliases.add(node.id.name);
    }
    if (node.id.type === "ObjectPattern") {
      for (const property of node.id.properties) {
        if (property.type !== "Property" || property.value.type !== "Identifier") continue;
        const key = keyName(property.key);
        if (key !== undefined && hooks.has(key)) aliases.add(property.value.name);
      }
    }
    return undefined;
  });
  return aliases;
}
