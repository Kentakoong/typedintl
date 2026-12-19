import { MagicString } from "magic-string";
import type {
  ExportDefaultDeclaration,
  ExportNamedDeclaration,
  Expression,
  ImportDeclaration,
  Node,
  Program,
  VariableDeclarator,
} from "oxc-parser";
import {
  importedAs,
  type DefineCall,
  defineCallOf,
  type LanguageFileShape,
  languageFileShape,
  languageFileSource,
  namespaceBinding,
  topLevelConsts,
} from "../../catalog/namespace-module.js";
import { parse, walk } from "./ast.js";
import { addImports, importedNames, importsOf, referencedNames, removeImports } from "./imports.js";

const CORE = "@typedintl/core";
const IDENTIFIER_KEY_RE = /^(\s*)"([A-Za-z_$][\w$]*)":/gmu;

/** What converting one catalog file gave. */
export type CatalogResult =
  | { readonly kind: "unchanged" }
  | { readonly kind: "changed"; readonly content: string; readonly exportName?: string | undefined }
  | { readonly kind: "problem"; readonly message: string };

/**
 * A language file's role: the main language (the config's default locale) defines the namespace,
 * every other one is plain words checked against it, `satisfies TranslationOf<typeof ns>` with
 * `import type ns from "<specifier>"`.
 */
export interface LanguageRole {
  readonly main: boolean;
  /** The dotted namespace (names the type binding). */
  readonly namespace: string;
  /** The specifier another language imports the namespace's type by (`#locales/checkout`). */
  readonly specifier: string;
}

/** The catalog's export: a default export, or the named `const` export the runtime read. */
type FoundExport =
  | {
      readonly kind: "default";
      readonly statement: ExportDefaultDeclaration;
      readonly value: Expression;
    }
  | {
      readonly kind: "named";
      readonly statement: ExportNamedDeclaration;
      readonly declarator: VariableDeclarator & { readonly id: { readonly name: string } };
      readonly value: Expression;
    };

const camelName = (segment: string): string =>
  segment.replaceAll(/[-_ ]+(.)/gu, (_match, next: string) => next.toUpperCase());

/** The named `const` exports of a module. */
function namedConstExports(program: Program): Extract<FoundExport, { kind: "named" }>[] {
  const found: Extract<FoundExport, { kind: "named" }>[] = [];
  for (const statement of program.body) {
    if (statement.type !== "ExportNamedDeclaration") continue;
    const declaration = statement.declaration;
    if (declaration?.type !== "VariableDeclaration") continue;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type !== "Identifier" || declarator.init == null) continue;
      if (declaration.declarations.length !== 1) continue;
      found.push({
        kind: "named",
        statement,
        declarator: { ...declarator, id: declarator.id },
        value: declarator.init,
      });
    }
  }
  return found;
}

const isExpression = (node: Node): node is Expression =>
  !node.type.endsWith("Declaration") && node.type !== "TSInterfaceDeclaration";

/**
 * The export a catalog module holds its words in, as the 0.3 runtime read it: the default export,
 * else the export named like its namespace, else its only `const` export.
 */
function findExport(program: Program, namespace: string): FoundExport | undefined {
  for (const statement of program.body) {
    if (statement.type !== "ExportDefaultDeclaration") continue;
    const value = statement.declaration;
    if (!isExpression(value)) return undefined;
    return { kind: "default", statement, value };
  }
  const named = namedConstExports(program);
  const last = namespace.split(".").at(-1) ?? "";
  return (
    named.find((entry) => entry.declarator.id.name === last) ??
    named.find((entry) => entry.declarator.id.name === camelName(last)) ??
    (named.length === 1 ? named[0] : undefined)
  );
}

/** `expr` without `as const`, its checks (by one of `checks`) and parentheses (other wrappers stay). */
function strip(expr: Expression, checks: ReadonlySet<string>): Expression {
  let current = expr;
  for (;;) {
    if (current.type === "TSAsExpression" && isConstType(current.typeAnnotation)) {
      current = current.expression;
    } else if (
      current.type === "TSSatisfiesExpression" &&
      isTypeNamed(current.typeAnnotation, checks)
    ) {
      current = current.expression;
    } else if (current.type === "ParenthesizedExpression") {
      current = current.expression;
    } else {
      return current;
    }
  }
}

const isConstType = (node: Node): boolean =>
  node.type === "TSTypeReference" &&
  node.typeName.type === "Identifier" &&
  node.typeName.name === "const";

/** Whether a type is a reference to one of `names` (`LocaleShape<…>`). */
const isTypeNamed = (node: Node, names: ReadonlySet<string>): boolean =>
  node.type === "TSTypeReference" &&
  node.typeName.type === "Identifier" &&
  names.has(node.typeName.name);

const LOCALE_SHAPE = "LocaleShape";

/** The names a module calls 0.3's check by. */
const oldCheckNames = (program: Program): Set<string> =>
  importedAs(program, LOCALE_SHAPE).add(LOCALE_SHAPE);

/** The names of the checks the words drop before they get their role's: 0.3's, or another language's. */
const checkNames = (program: Program): Set<string> =>
  new Set([...oldCheckNames(program), "TranslationOf", ...importedAs(program, "TranslationOf")]);

/** A `[start, end)` range of the source. */
type Range = readonly [number, number];

/**
 * 0.3's checks inside `expr`, as the ranges to remove: ` satisfies LocaleShape<…>`, with the
 * `as const` it was written after (the new check needs none).
 */
function oldChecks(program: Program, expr: Expression): Range[] {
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

/** The source of `expr` without `ranges`. */
function textWithout(code: string, expr: Node, ranges: readonly Range[]): string {
  let text = "";
  let at = expr.start;
  for (const [start, end] of ranges.toSorted(([left], [right]) => left - right)) {
    text += code.slice(at, Math.max(at, start));
    at = Math.max(at, end);
  }
  return text + code.slice(at, expr.end);
}

/** Whether `name` is read anywhere in the module outside `statement`. */
function readElsewhere(program: Program, statement: Node, name: string): boolean {
  return referencedNames(program, [[statement.start, statement.end]]).has(name);
}

/** Names the module declares at its top level (imports included). */
function declaredNames(program: Program): Set<string> {
  const names = importedNames(program);
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type === "VariableDeclaration") {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type === "Identifier") names.add(declarator.id.name);
      }
    } else if (
      (declaration?.type === "FunctionDeclaration" || declaration?.type === "ClassDeclaration") &&
      declaration.id != null
    ) {
      names.add(declaration.id.name);
    }
  }
  return names;
}

/** The type binding of the namespace in a language file: its last segment, free in the file. */
function typeBinding(namespace: string, taken: ReadonlySet<string>): string {
  const base = namespaceBinding(namespace);
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix++) {
    if (!taken.has(`${base}${suffix}`)) return `${base}${suffix}`;
  }
}

/**
 * The program as {@link addImports} should see it once the imports in `unused` are gone: a
 * declaration losing all its bindings is no place to add to or anchor on.
 */
function withoutUnused(program: Program, unused: ReadonlySet<string>): Program {
  const body = program.body.flatMap((statement) => {
    if (statement.type !== "ImportDeclaration" || statement.specifiers.length === 0) {
      return [statement];
    }
    const kept = statement.specifiers.filter((specifier) => !unused.has(specifier.local.name));
    if (kept.length === 0) return [];
    // Types alone are left of it: `removeImports` made it an `import type`.
    const types =
      kept.length < statement.specifiers.length &&
      kept.every(
        (specifier) => specifier.type === "ImportSpecifier" && specifier.importKind === "type",
      );
    return [types ? { ...statement, importKind: "type" as const } : statement];
  });
  return { ...program, body };
}

/** The imports read before an edit and not after it (the edit replaced the `skip` ranges). */
function unreadAfter(program: Program, skip: readonly (readonly [number, number])[]): Set<string> {
  const before = referencedNames(program);
  const after = referencedNames(program, skip);
  return new Set(
    [...importedNames(program)].filter((name) => before.has(name) && !after.has(name)),
  );
}

/** The start of the line of the module's first import, if it has one. */
function firstImportLine(code: string, program: Program): number | undefined {
  const first = importsOf(program)[0];
  return first === undefined ? undefined : code.lastIndexOf("\n", first.start - 1) + 1;
}

/** The core imports a language file in a role needs. */
const coreNames = (main: boolean) => [
  {
    specifier: CORE,
    names: [main ? { name: "defineMessages", type: false } : { name: "TranslationOf", type: true }],
  },
];

/** The declaration that imports `binding` by default. */
function defaultImport(program: Program, binding: string): ImportDeclaration | undefined {
  return importsOf(program).find((declaration) =>
    declaration.specifiers.some(
      (specifier) =>
        specifier.type === "ImportDefaultSpecifier" && specifier.local.name === binding,
    ),
  );
}

/**
 * Another language's file that is checked already: unchanged when the check names its namespace
 * through a type import, else the check's import is pointed at it and made a type import (a value
 * import would put the main language's words into this language's).
 */
function pointCheck(
  edit: MagicString,
  program: Program,
  checked: NonNullable<LanguageFileShape["checkedAgainst"]>,
  role: LanguageRole,
): CatalogResult | undefined {
  if (checked.specifier === role.specifier && checked.typeOnly) return undefined;
  const found = defaultImport(program, checked.binding);
  if (found === undefined) {
    return {
      kind: "problem",
      message: `its check names ${checked.binding}, which no default import binds`,
    };
  }
  if (checked.specifier !== role.specifier) {
    edit.overwrite(found.source.start, found.source.end, JSON.stringify(role.specifier));
  }
  if (!checked.typeOnly) {
    if (found.specifiers.length > 1) {
      return {
        kind: "problem",
        message: `it imports ${checked.binding} as a value beside other names; import it alone, as a type`,
      };
    }
    edit.appendLeft(found.start + "import".length, " type");
  }
  return undefined;
}

/**
 * A language file that default-exports `defineMessages(…)` already, given the form of its role:
 * the main language's check goes (it is circular); another language's words lose the call and
 * gain the check, or have it pointed at their namespace. This is how a change of the default
 * locale swaps the two forms.
 */
function reshape(code: string, program: Program, role: LanguageRole): CatalogResult {
  const statement = program.body.find((entry) => entry.type === "ExportDefaultDeclaration");
  const declaration = statement?.declaration;
  const call = defineCallOf(program);
  if (declaration === undefined || !isExpression(declaration) || call === undefined) {
    return { kind: "unchanged" };
  }
  let exported = declaration;
  while (exported.type === "ParenthesizedExpression") exported = exported.expression;
  const file = { code, program, exported };
  return role.main ? uncheckMain(file) : plainOther(file, call, declaration, role);
}

/** A language file being reshaped: its source, and its default export (parentheses off). */
interface Reshaped {
  readonly code: string;
  readonly program: Program;
  readonly exported: Expression;
}

/** The main language's `defineMessages(…)`: a check on the export goes (it is circular). */
function uncheckMain({ code, program, exported }: Reshaped): CatalogResult {
  const checked = languageFileShape(program).checkedAgainst;
  if (checked === undefined || exported.type !== "TSSatisfiesExpression") {
    return { kind: "unchanged" };
  }
  const edit = new MagicString(code);
  const range = [exported.expression.end, exported.end] as const;
  edit.remove(range[0], range[1]);
  removeImports(edit, code, program, unreadAfter(program, [range]));
  return { kind: "changed", content: edit.toString() };
}

/** Another language's `defineMessages(…)`: the words, plain, checked against its namespace. */
function plainOther(
  file: Reshaped,
  call: DefineCall,
  declaration: Expression,
  role: LanguageRole,
): CatalogResult {
  const { code, program, exported } = file;
  const checked = languageFileShape(program).checkedAgainst;
  const edit = new MagicString(code);
  // `defineMessages(` and `)` go.
  const removed: Range[] = [
    [call.start, call.argument.start],
    [call.argument.end, call.end],
    ...oldChecks(program, call.argument),
  ];
  for (const [from, to] of removed) edit.remove(from, to);
  const unused = unreadAfter(program, removed);
  removeImports(edit, code, program, unused);
  const binding = checked?.binding ?? typeBinding(role.namespace, declaredNames(program));
  const check = ` satisfies TranslationOf<typeof ${binding}>`;
  if (call.start >= declaration.start && call.end <= declaration.end) {
    if (checked === undefined) edit.appendLeft(exported.end, check);
  } else if (moveCheckOnto(edit, file, call)) {
    // Plain words keep their literal types only where the check is written on them: a check on
    // the export of the const, or in a statement of its own, moves onto the const's words.
    edit.appendLeft(call.argument.end, check);
  }
  if (checked !== undefined) {
    const problem = pointCheck(edit, program, checked, role);
    return problem ?? { kind: "changed", content: edit.toString() };
  }
  addImports(edit, withoutUnused(program, unused), {
    defaults: [{ specifier: role.specifier, defaultName: binding, typeOnly: true }],
    named: coreNames(false),
    at: firstImportLine(code, program),
  });
  return { kind: "changed", content: edit.toString() };
}

/**
 * A language file whose default export names a `const` of `defineMessages(…)`: removes a check on
 * the export or in a statement of its own. Returns whether the const's words need the check (they
 * do not when the const already carries it).
 */
function moveCheckOnto(edit: MagicString, file: Reshaped, call: DefineCall): boolean {
  const { code, program, exported } = file;
  if (exported.type === "TSSatisfiesExpression") {
    edit.remove(exported.expression.end, exported.end);
  }
  const name = unwrapName(exported);
  for (const stmt of program.body) {
    if (
      stmt.type === "ExpressionStatement" &&
      stmt.expression.type === "TSSatisfiesExpression" &&
      unwrapName(stmt.expression.expression) === name
    ) {
      edit.remove(stmt.start, stmt.end + (code[stmt.end] === "\n" ? 1 : 0));
    }
  }
  return !checkedConst(program, call);
}

/** Whether the `const` that holds `call` carries a check (`const w = defineMessages(…) satisfies …`). */
function checkedConst(program: Program, call: DefineCall): boolean {
  return program.body.some((stmt) => {
    const decl = stmt.type === "ExportNamedDeclaration" ? stmt.declaration : stmt;
    if (decl?.type !== "VariableDeclaration") return false;
    return decl.declarations.some((item) => {
      let init = item.init;
      while (init?.type === "ParenthesizedExpression") init = init.expression;
      return (
        init?.type === "TSSatisfiesExpression" && init.start <= call.start && call.end <= init.end
      );
    });
  });
}

/** The identifier an expression is, through parentheses and type assertions. */
function unwrapName(expr: Expression): string | undefined {
  let node = expr;
  while (
    node.type === "ParenthesizedExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSAsExpression"
  ) {
    node = node.expression;
  }
  return node.type === "Identifier" ? node.name : undefined;
}

/** The names a type binding may not take: the module's, but for an export's own that goes. */
function namesTaken(
  program: Program,
  found: NonNullable<ReturnType<typeof findExport>>,
): Set<string> {
  const taken = declaredNames(program);
  if (
    found.kind === "named" &&
    !readElsewhere(program, found.statement, found.declarator.id.name)
  ) {
    taken.delete(found.declarator.id.name);
  }
  return taken;
}

/** The expression that holds the words of `expr`: the top-level `const` it names, else itself. */
function wordsOf(program: Program, expr: Expression): Expression {
  const name = unwrapName(expr);
  return (name === undefined ? undefined : topLevelConsts(program).get(name)) ?? expr;
}

/** Another language's plain words, checked already: the check's import pointed at its namespace. */
function repointed(
  code: string,
  program: Program,
  checked: NonNullable<LanguageFileShape["checkedAgainst"]>,
  role: LanguageRole,
): CatalogResult {
  const edit = new MagicString(code);
  const problem = pointCheck(edit, program, checked, role);
  if (problem !== undefined) return problem;
  // 0.3's check left beside the new one goes, with the imports only it read.
  const exported = findExport(program, role.namespace)?.value;
  const value = exported === undefined ? undefined : wordsOf(program, exported);
  const old = [exported, value].flatMap((expr) =>
    expr === undefined ? [] : oldChecks(program, expr),
  );
  if (old.length > 0) {
    for (const [start, end] of old) edit.remove(start, end);
    removeImports(edit, code, program, unreadAfter(program, old));
  }
  return edit.hasChanged() ? { kind: "changed", content: edit.toString() } : { kind: "unchanged" };
}

/** A language file whose default export names the `const` of its words. */
interface HeldWords {
  readonly code: string;
  readonly program: Program;
  readonly role: LanguageRole;
  readonly checks: ReadonlySet<string>;
  /** The const's value. */
  readonly held: Expression;
  /** The default export. */
  readonly exported: Expression;
}

/** The ranges of `outer` around `kept`. */
const around = (outer: Node, kept: Node): Range[] => [
  [outer.start, kept.start],
  [kept.end, outer.end],
];

/** Another language's words in a `const`: the old checks go, the new one is written on the words. */
function checkConst(file: HeldWords): CatalogResult {
  const { code, program, role, checks, held, exported } = file;
  const edit = new MagicString(code);
  const inner = strip(held, checks);
  const name = strip(exported, checks);
  const removed = [
    ...around(held, inner),
    ...around(exported, name),
    ...oldChecks(program, inner),
  ].filter(([start, end]) => start < end);
  for (const [start, end] of removed) edit.remove(start, end);
  const binding = typeBinding(role.namespace, declaredNames(program));
  edit.appendLeft(inner.end, ` satisfies TranslationOf<typeof ${binding}>`);
  const unused = unreadAfter(program, removed);
  removeImports(edit, code, program, unused);
  addImports(edit, withoutUnused(program, unused), {
    defaults: [{ specifier: role.specifier, defaultName: binding, typeOnly: true }],
    named: coreNames(false),
    at: firstImportLine(code, program),
  });
  return { kind: "changed", content: edit.toString() };
}

/**
 * Convert a language file to the form its role gives it: the main language's
 * `export default defineMessages({ … })`, every other one's plain words
 * `export default { … } satisfies TranslationOf<typeof ns>`. A 0.3 module (a default
 * or named export, `as const`, `satisfies LocaleShape<…>`) keeps its words, comments and key
 * order; what only the old export's types read is no longer imported.
 *
 * @param file - The file (absolute).
 * @param code - Its source.
 * @param role - Its role.
 * @returns The new source, and the named export it replaced (importers then import the default).
 */
export function convertLanguageFile(file: string, code: string, role: LanguageRole): CatalogResult {
  const { program, ok } = parse(file, code);
  if (!ok) return { kind: "problem", message: "it does not parse; left as it is" };
  const shape = languageFileShape(program);
  if (shape.defines) return reshape(code, program, role);
  if (!role.main && shape.checkedAgainst !== undefined) {
    return repointed(code, program, shape.checkedAgainst, role);
  }
  const found = findExport(program, role.namespace);
  if (found === undefined) {
    return {
      kind: "problem",
      message: "no default export or `export const` holds its words; left as it is",
    };
  }
  return convertExport(code, program, role, found);
}

/** The module's words, held by its export `found`, in the form of its role. */
function convertExport(
  code: string,
  program: Program,
  role: LanguageRole,
  found: FoundExport,
): CatalogResult {
  const edit = new MagicString(code);
  const checks = checkNames(program);
  const inner = strip(found.value, checks);
  // `const th = { … }; export default th;`: the check goes on the words, where they keep their
  // literal types.
  const held = role.main ? inner : wordsOf(program, inner);
  if (held !== inner)
    return checkConst({ code, program, role, checks, held, exported: found.value });
  const old = oldChecks(program, inner);
  const words = textWithout(code, inner, old);
  // The export's own name goes with it (`export const common = …`): the binding may take it.
  const binding = role.main ? undefined : typeBinding(role.namespace, namesTaken(program, found));
  const check = binding === undefined ? "" : ` satisfies TranslationOf<typeof ${binding}>`;
  let exportName: string | undefined;
  let replaced: Range[] = [
    [found.statement.start, inner.start],
    [inner.end, found.statement.end],
    ...old,
  ];
  if (found.kind === "named" && readElsewhere(program, found.statement, found.declarator.id.name)) {
    if (!role.main) {
      return {
        kind: "problem",
        message: `${found.declarator.id.name} is read in the module itself`,
      };
    }
    exportName = found.declarator.id.name;
    edit.remove(found.statement.start, found.declarator.start);
    edit.prependLeft(found.statement.start, "const ");
    edit.append(`\nexport default defineMessages(${exportName});\n`);
    replaced = [];
  } else {
    if (found.kind === "named") exportName = found.declarator.id.name;
    edit.overwrite(
      found.statement.start,
      found.statement.end,
      `export default ${role.main ? `defineMessages(${words})` : `${words}${check}`};`,
    );
  }
  const unused = unreadAfter(program, replaced);
  removeImports(edit, code, program, unused);
  addImports(edit, withoutUnused(program, unused), {
    defaults:
      binding === undefined
        ? []
        : [{ specifier: role.specifier, defaultName: binding, typeOnly: true }],
    named: coreNames(role.main),
    at: firstImportLine(code, program),
  });
  return {
    kind: "changed",
    content: edit.toString(),
    exportName,
  };
}

/** A TypeScript object literal for JSON words: as `JSON.stringify` prints it, keys unquoted. */
export function objectLiteral(value: unknown): string {
  return JSON.stringify(value, null, 2).replaceAll(IDENTIFIER_KEY_RE, "$1$2:");
}

/**
 * The `.ts` language file a JSON catalog becomes: the same words, in the form of its role.
 *
 * @param json - The JSON catalog's text.
 * @param role - Its role.
 * @returns The module's source.
 */
export function jsonLanguageFile(json: string, role: LanguageRole): string {
  const value: unknown = JSON.parse(json.startsWith("\uFEFF") ? json.slice(1) : json);
  return languageFileSource({
    words: objectLiteral(value),
    translationOf: role.main
      ? undefined
      : { binding: namespaceBinding(role.namespace), specifier: role.specifier },
  });
}
