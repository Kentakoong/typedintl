import { isArr, isObj } from "@typedintl/shared";
import { visitorKeys, type Expression, type Node, type Program } from "oxc-parser";
import { parseModule } from "../../catalog/parse-module.js";

/** A parsed module: its program, and whether it parsed without errors. */
export interface Parsed {
  readonly program: Program;
  readonly ok: boolean;
}

/**
 * Parse `code` as the module `file` (its extension picks the dialect).
 *
 * @param file - Path, for the dialect.
 * @param code - Source.
 * @returns The program, and `ok: false` when it has syntax errors (left untouched then).
 */
export function parse(file: string, code: string): Parsed {
  const result = parseModule(file, code);
  return { program: result.program, ok: result.errors.length === 0 };
}

const isAstNode = (value: unknown): value is Node =>
  isObj(value) && typeof value["type"] === "string" && typeof value["start"] === "number";

/**
 * Visit `node` and its descendants depth first, types included; `visit` gets each node's
 * ancestors, nearest last. Returning `false` skips the node's children.
 *
 * @param node - Where to start.
 * @param visit - Called once per node.
 */
export function walk(
  node: Node,
  visit: (node: Node, parents: readonly Node[]) => boolean | void,
): void {
  const parents: Node[] = [];
  const enter = (current: Node): void => {
    if (visit(current, parents) === false) return;
    parents.push(current);
    for (const key of visitorKeys[current.type] ?? []) {
      const child: unknown = Reflect.get(current, key);
      if (isArr(child)) {
        for (const item of child) if (isAstNode(item)) enter(item);
      } else if (isAstNode(child)) enter(child);
    }
    parents.pop();
  };
  enter(node);
}

/** `expr` without parentheses, `as`, `satisfies` and `!` around it. */
export function unwrap(expr: Expression): Expression {
  let current = expr;
  while (
    current.type === "ParenthesizedExpression" ||
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression"
  ) {
    current = current.expression;
  }
  return current;
}

/** The text of a string literal or a template literal without substitutions. */
export function staticString(node: Node | null | undefined): string | undefined {
  if (node == null) return undefined;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

/** The name of a non-computed property key (`a`, `"a"`). */
export function keyName(node: Node): string | undefined {
  if (node.type === "Identifier") return node.name;
  return staticString(node);
}

/** The name a call's callee ends with: `f` of `f()`, `a.b.f()`. */
export function calleeName(callee: Node): string | undefined {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && !callee.computed) return callee.property.name;
  return undefined;
}

/** Line (1-based) of `offset` in `code`. */
export function lineOf(code: string, offset: number): number {
  let line = 1;
  for (let at = code.indexOf("\n"); at !== -1 && at < offset; at = code.indexOf("\n", at + 1)) {
    line++;
  }
  return line;
}
