import type { Expression, Node, Program } from "oxc-parser";
import { importedAs } from "../../catalog/namespace-module.js";
import { lineOf, parse, walk } from "./ast.js";

// 0.3's check of a language file, `LocaleShape<typeof en>`, in the forms a file writes it.

/** A `[start, end)` range of the source. */
export type Range = readonly [number, number];

const LOCALE_SHAPE = "LocaleShape";

/** The names a module calls 0.3's check by. */
export const oldCheckNames = (program: Program): Set<string> =>
  importedAs(program, LOCALE_SHAPE).add(LOCALE_SHAPE);

/** Whether a type is `const` (`as const`). */
export const isConstType = (node: Node): boolean =>
  node.type === "TSTypeReference" &&
  node.typeName.type === "Identifier" &&
  node.typeName.name === "const";

/** Whether a type is a reference to one of `names` (`LocaleShape<…>`, `core.LocaleShape<…>`). */
export function isTypeNamed(node: Node, names: ReadonlySet<string>): boolean {
  if (node.type !== "TSTypeReference") return false;
  const { typeName } = node;
  if (typeName.type === "Identifier") return names.has(typeName.name);
  return typeName.type === "TSQualifiedName" && names.has(typeName.right.name);
}

/**
 * 0.3's checks inside `expr`, as the ranges to remove: ` satisfies LocaleShape<…>`, with the
 * `as const` it was written after (the new check needs none).
 */
export function oldChecks(program: Program, expr: Expression): Range[] {
  const names = oldCheckNames(program);
  const ranges: Range[] = [];
  walk(expr, (node) => {
    if (node.type !== "TSSatisfiesExpression" || !isTypeNamed(node.typeAnnotation, names)) {
      return undefined;
    }
    const { expression } = node;
    const words =
      expression.type === "TSAsExpression" && isConstType(expression.typeAnnotation)
        ? expression.expression
        : expression;
    ranges.push([words.end, node.end]);
    return undefined;
  });
  return ranges;
}

/** `name satisfies LocaleShape<…>;`, a statement of its own: its range, with its line's end. */
function statedCheck(
  code: string,
  statement: Node,
  name: string,
  names: ReadonlySet<string>,
): Range[] {
  if (statement.type !== "ExpressionStatement") return [];
  const { expression } = statement;
  return expression.type === "TSSatisfiesExpression" &&
    expression.expression.type === "Identifier" &&
    expression.expression.name === name &&
    isTypeNamed(expression.typeAnnotation, names)
    ? [[statement.start, statement.end + (code[statement.end] === "\n" ? 1 : 0)]]
    : [];
}

/** The type of the const `name`, where `statement` declares it with 0.3's check. */
function typedCheck(statement: Node, name: string, names: ReadonlySet<string>): Range[] {
  const declared = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
  if (declared?.type !== "VariableDeclaration") return [];
  return declared.declarations.flatMap(({ id }): Range[] => {
    const type = id.type === "Identifier" && id.name === name ? id.typeAnnotation : undefined;
    return type != null && isTypeNamed(type.typeAnnotation, names) ? [[type.start, type.end]] : [];
  });
}

/**
 * 0.3's checks of the const `name` outside its words, as the ranges to remove: the const's type
 * (`const th: LocaleShape<…> = …`) and a statement of its own (`th satisfies LocaleShape<…>;`).
 */
export function oldChecksOf(code: string, program: Program, name: string): Range[] {
  const names = oldCheckNames(program);
  return program.body.flatMap((statement) => [
    ...statedCheck(code, statement, name, names),
    ...typedCheck(statement, name, names),
  ]);
}

/** The line of the first 0.3 check left in a language file, if one is. */
export function oldCheckLine(file: string, code: string): number | undefined {
  if (!code.includes(LOCALE_SHAPE)) return undefined;
  const { program } = parse(file, code);
  const names = oldCheckNames(program);
  let line: number | undefined;
  walk(program, (node) => {
    if (line === undefined && isTypeNamed(node, names)) line = lineOf(code, node.start);
    return line === undefined;
  });
  return line;
}
