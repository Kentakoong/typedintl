import {
  parseSync,
  type Argument,
  type Expression,
  type Program,
  type Statement,
} from "oxc-parser";
import { parseGateProblem } from "./parse-gate.js";

export { parseGateProblem } from "./parse-gate.js";
import { buildLineStarts } from "./value-tree.js";

/**
 * A namespace's language files, read as code. The main language (the config's default locale)
 * default-exports `defineMessages({ ... })`, and code imports a namespace through the package's
 * `imports` entry (`#locales/checkout`), which resolves to that file. Every other language
 * default-exports its words as a plain object, checked against the main language's in the same
 * statement:
 *
 * ```ts
 * // locales/checkout/en.ts (the main language)
 * import { defineMessages } from "@typedintl/core";
 *
 * export default defineMessages({ title: "Checkout" });
 *
 * // locales/checkout/th.ts
 * import type { TranslationOf } from "@typedintl/core";
 * import type checkout from "#locales/checkout";
 *
 * export default { title: "ชำระเงิน" } satisfies TranslationOf<typeof checkout>;
 * ```
 */

const CORE = "@typedintl/core";
const DEFINE_MESSAGES = "defineMessages";
const TRANSLATION_OF = "TranslationOf";
const MODULE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/u;

type ImportDeclaration = Extract<Statement, { type: "ImportDeclaration" }>;

function unwrap(expr: Expression): Expression {
  let node = expr;
  while (
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "ParenthesizedExpression"
  ) {
    node = node.expression;
  }
  return node;
}

/** Local names `defineMessages` is imported as from `@typedintl/core` (value imports only). */
function defineMessagesNames(program: Program): Set<string> {
  const names = new Set<string>();
  for (const stmt of program.body) {
    if (stmt.type !== "ImportDeclaration" || stmt.importKind === "type") continue;
    if (stmt.source.value !== CORE) continue;
    for (const spec of stmt.specifiers) {
      if (spec.type !== "ImportSpecifier" || spec.importKind === "type") continue;
      const imported =
        spec.imported.type === "Identifier" ? spec.imported.name : spec.imported.value;
      if (imported === DEFINE_MESSAGES) names.add(spec.local.name);
    }
  }
  return names;
}

/** Whether `expr` is a call of `defineMessages` (by one of `names`) with its words, and options or not. */
function isDefineCall(expr: Expression, names: ReadonlySet<string>): boolean {
  const node = unwrap(expr);
  if (node.type !== "CallExpression" || ![1, 2].includes(node.arguments.length)) return false;
  const callee = unwrap(node.callee);
  return (
    callee.type === "Identifier" &&
    names.has(callee.name) &&
    node.arguments[0]?.type !== "SpreadElement"
  );
}

/** `const <name> = <init>` at the top level of the module, by name. */
export function topLevelConsts(program: Program): Map<string, Expression> {
  const consts = new Map<string, Expression>();
  for (const stmt of program.body) {
    const decl = stmt.type === "ExportNamedDeclaration" ? stmt.declaration : stmt;
    if (decl?.type !== "VariableDeclaration" || decl.kind !== "const") continue;
    for (const item of decl.declarations) {
      if (item.id.type === "Identifier" && item.init !== null) consts.set(item.id.name, item.init);
    }
  }
  return consts;
}

/** What a module default-exports: a binding's name, or an expression. */
type DefaultExport =
  | { readonly name: string; readonly at: number }
  | { readonly expr: Expression; readonly at: number };

/** The module's default export (`export default x`, or `export { x as default }`). */
function defaultExportOf(program: Program): DefaultExport | undefined {
  for (const stmt of program.body) {
    if (stmt.type === "ExportDefaultDeclaration") {
      const decl = stmt.declaration;
      if (
        decl.type === "FunctionDeclaration" ||
        decl.type === "ClassDeclaration" ||
        decl.type === "TSInterfaceDeclaration" ||
        decl.type === "TSDeclareFunction"
      ) {
        return undefined;
      }
      const expr = unwrap(decl);
      return expr.type === "Identifier"
        ? { name: expr.name, at: expr.start }
        : { expr, at: expr.start };
    }
    if (stmt.type === "ExportNamedDeclaration" && stmt.source === null) {
      for (const spec of stmt.specifiers) {
        const exported =
          spec.exported.type === "Identifier" ? spec.exported.name : spec.exported.value;
        if (exported === "default" && spec.local.type === "Identifier") {
          return { name: spec.local.name, at: spec.start };
        }
      }
    }
  }
  return undefined;
}

/**
 * Whether a parsed module is a namespace handle: its default export is `defineMessages(...)`
 * imported from `@typedintl/core` (under any local name), called in the export or in a top-level
 * `const` the export names.
 *
 * @param program - The parsed module.
 * @returns `true` for a namespace module.
 */
function isNamespaceProgram(program: Program): boolean {
  const names = defineMessagesNames(program);
  if (names.size === 0) return false;
  const exported = defaultExportOf(program);
  if (exported === undefined) return false;
  if ("expr" in exported) return isDefineCall(exported.expr, names);
  const init = topLevelConsts(program).get(exported.name);
  return init !== undefined && isDefineCall(init, names);
}

const MENTIONS_RE = /defineMessages/u;

/**
 * {@link isNamespaceProgram} on a module's source. A module that does not mention
 * `defineMessages`, or does not parse, is not a namespace.
 *
 * @param code - The module's source.
 * @param file - Its file name (the parser reads TypeScript and JSX from the extension).
 * @returns `true` for a namespace module.
 */
export const isNamespaceSource = (code: string, file?: string): boolean =>
  namespaceKind(code, file) !== undefined;

/** The binding a language file gives its namespace's type: the namespace's last segment. */
export function namespaceBinding(namespace: string): string {
  const last = namespace.split(".").at(-1) ?? namespace;
  const camel = last.replaceAll(/[^A-Za-z0-9_$]+(.)?/gu, (_, next: string | undefined) =>
    next === undefined ? "" : next.toUpperCase(),
  );
  const head = camel.charAt(0).toLowerCase() + camel.slice(1);
  if (head.length === 0 || /^\d/u.test(head) || RESERVED.has(head) || TAKEN.has(head)) {
    return "namespace";
  }
  return head;
}

/** Names a language file binds itself. */
const TAKEN: ReadonlySet<string> = new Set([DEFINE_MESSAGES, TRANSLATION_OF]);

const RESERVED: ReadonlySet<string> = new Set(
  (
    "break case catch class const continue debugger default delete do else enum export extends " +
    "false finally for function if import in instanceof new null return super switch this throw " +
    "true try typeof var void while with yield let static implements interface package private " +
    "protected public await arguments eval undefined"
  ).split(" "),
);

/**
 * A language file in the form its role gives it: the main language's `defineMessages({ ... })`,
 * every other one plain words checked against it.
 *
 * @param input - The words (an object literal's source), and for a language other than the main
 *   one, the namespace's type binding and specifier (`#locales/checkout`).
 * @returns The file's source.
 */
export function languageFileSource(input: {
  readonly words: string;
  readonly translationOf?: { readonly binding: string; readonly specifier: string } | undefined;
}): string {
  const { words, translationOf: of } = input;
  if (of === undefined) {
    return [
      `import { ${DEFINE_MESSAGES} } from "${CORE}";`,
      "",
      `export default ${DEFINE_MESSAGES}(${words});`,
      "",
    ].join("\n");
  }
  return [
    `import type { ${TRANSLATION_OF} } from "${CORE}";`,
    `import type ${of.binding} from ${JSON.stringify(of.specifier)};`,
    "",
    `export default ${words} satisfies ${TRANSLATION_OF}<typeof ${of.binding}>;`,
    "",
  ].join("\n");
}

/** A way a language file departs from the form of its role. */
export interface FormProblem {
  /**
   * What is wrong: the main language lacks `defineMessages` (`define-missing`) or checks itself
   * (`check-circular`) or gives `defineMessages` options that cannot be read (`options-unread`);
   * another language calls `defineMessages` (`define-extra`), lacks its check
   * (`check-missing`), checks against another namespace (`check-wrong`) or imports it as a value
   * (`check-value-import`). Any language file holds code (`runs`), a value only running it gives
   * (`value-unread`) or a key that reaches an object's prototype (`prototype-key`); under
   * `wordsOnly`, a value import (`value-import`), a statement besides its words (`not-inline`), a
   * spread (`spread`), `as const` (`as-const`) or a value that is not a string (`not-words`).
   */
  readonly kind:
    | "define-missing"
    | "check-circular"
    | "options-unread"
    | "define-extra"
    | "check-missing"
    | "check-wrong"
    | "check-value-import"
    | "runs"
    | "value-unread"
    | "prototype-key"
    | "not-words"
    | "value-import"
    | "not-inline"
    | "spread"
    | "as-const";
  /** Offset in the source. */
  readonly at: number;
  readonly message: string;
}

const importedName = (spec: ImportDeclaration["specifiers"][number]): string | undefined => {
  if (spec.type !== "ImportSpecifier") return undefined;
  return spec.imported.type === "Identifier" ? spec.imported.name : spec.imported.value;
};

/** What a language file's default export is, as the form rules read it. */
export interface LanguageFileShape {
  /** It default-exports `defineMessages({ ... })` from `@typedintl/core`. */
  readonly defines: boolean;
  /**
   * The `TranslationOf<typeof x>` its export satisfies, if any: the type binding, its import, and
   * whether that import is a type import (`import type x from ...`).
   */
  readonly checkedAgainst:
    | {
        readonly binding: string;
        readonly specifier: string | undefined;
        readonly typeOnly: boolean;
      }
    | undefined;
  /** Where its default export starts (0 without one). */
  readonly at: number;
}

/** The default export as written (a `satisfies` kept), and where it starts. */
function writtenDefaultExport(
  program: Program,
): { readonly expr: Expression; readonly at: number } | undefined {
  for (const stmt of program.body) {
    if (stmt.type === "ExportDefaultDeclaration") {
      const decl = stmt.declaration;
      if (
        decl.type === "FunctionDeclaration" ||
        decl.type === "ClassDeclaration" ||
        decl.type === "TSInterfaceDeclaration" ||
        decl.type === "TSDeclareFunction"
      ) {
        return undefined;
      }
      return { expr: decl, at: stmt.start };
    }
    if (stmt.type === "ExportNamedDeclaration" && stmt.source === null) {
      for (const spec of stmt.specifiers) {
        const exported =
          spec.exported.type === "Identifier" ? spec.exported.name : spec.exported.value;
        if (exported === "default" && spec.local.type === "Identifier") {
          return { expr: spec.local, at: spec.start };
        }
      }
    }
  }
  return undefined;
}

/** The namespace `expr satisfies TranslationOf<typeof x>` checks against, if it is one. */
function checkOf(
  program: Program,
  expr: Expression,
  translationOf: ReadonlySet<string>,
): LanguageFileShape["checkedAgainst"] {
  let node = expr;
  while (node.type === "ParenthesizedExpression") node = node.expression;
  if (node.type !== "TSSatisfiesExpression") return undefined;
  const type = node.typeAnnotation;
  if (
    type.type !== "TSTypeReference" ||
    type.typeName.type !== "Identifier" ||
    !translationOf.has(type.typeName.name)
  ) {
    return undefined;
  }
  const [argument] = type.typeArguments?.params ?? [];
  if (argument?.type !== "TSTypeQuery" || argument.exprName.type !== "Identifier") return undefined;
  const binding = argument.exprName.name;
  const found = defaultImportOf(program, binding);
  return { binding, specifier: found?.specifier, typeOnly: found?.typeOnly ?? false };
}

/** `name satisfies TranslationOf<typeof x>;` written as a statement of its own. */
function statementCheckOf(
  program: Program,
  name: string,
  translationOf: ReadonlySet<string>,
): LanguageFileShape["checkedAgainst"] {
  for (const stmt of program.body) {
    if (stmt.type !== "ExpressionStatement") continue;
    const expr = stmt.expression;
    if (expr.type !== "TSSatisfiesExpression") continue;
    const subject = unwrap(expr.expression);
    if (subject.type !== "Identifier" || subject.name !== name) continue;
    const found = checkOf(program, expr, translationOf);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * How a language file is written: whether it default-exports `defineMessages(...)`, and the
 * namespace its export is checked against (`satisfies TranslationOf<typeof checkout>`), with the
 * specifier that namespace is imported from. A default export that names a top-level `const` is
 * read through it: the call and its check may be on the const, on the export, or (the check) in a
 * statement of its own (`words satisfies TranslationOf<typeof checkout>;`).
 *
 * @param program - The parsed file.
 * @returns Its shape.
 */
export function languageFileShape(program: Program): LanguageFileShape {
  const exported = writtenDefaultExport(program);
  if (exported === undefined) return { defines: false, checkedAgainst: undefined, at: 0 };
  const { at } = exported;
  const names = defineMessagesNames(program);
  const translationOf = translationOfNames(program);
  const onExport = checkOf(program, exported.expr, translationOf);
  const value = unwrap(exported.expr);
  if (value.type !== "Identifier") {
    return { defines: isDefineCall(value, names), checkedAgainst: onExport, at };
  }
  const init = topLevelConsts(program).get(value.name);
  if (init === undefined) return { defines: false, checkedAgainst: onExport, at };
  return {
    defines: isDefineCall(init, names),
    checkedAgainst:
      onExport ??
      checkOf(program, init, translationOf) ??
      statementCheckOf(program, value.name, translationOf),
    at,
  };
}

/** Where a `defineMessages(<argument>)` call is, and its argument. */
export interface DefineCall {
  readonly start: number;
  readonly end: number;
  readonly argument: Expression;
  /** Its options (`{ bundled: true }`), as written. */
  readonly options: Argument | undefined;
}

/**
 * The `defineMessages(…)` call a language file default-exports: in the export, or in the
 * top-level `const` the export names.
 *
 * @param program - The parsed file.
 * @returns The call, or `undefined` when the file defines no namespace.
 */
export function defineCallOf(program: Program): DefineCall | undefined {
  const exported = writtenDefaultExport(program);
  if (exported === undefined) return undefined;
  let value = unwrap(exported.expr);
  if (value.type === "Identifier") {
    const init = topLevelConsts(program).get(value.name);
    if (init === undefined) return undefined;
    value = unwrap(init);
  }
  if (value.type !== "CallExpression" || !isDefineCall(value, defineMessagesNames(program))) {
    return undefined;
  }
  const [argument, options] = value.arguments;
  if (argument === undefined || argument.type === "SpreadElement") return undefined;
  return { start: value.start, end: value.end, argument, options };
}

/**
 * The expression a language file holds its words in: the argument of its `defineMessages(...)`, else
 * its default export, through `as`, `satisfies` and parentheses, and through the top-level `const`
 * an identifier names (`const en = { ... }; export default defineMessages(en)`).
 *
 * @param program - The parsed file.
 * @returns The words' expression (an object literal when the file is plain data), or `undefined`.
 */
export function wordsExpression(program: Program): Expression | undefined {
  const consts = topLevelConsts(program);
  const resolve = (expr: Expression | undefined): Expression | undefined => {
    let value = expr === undefined ? undefined : unwrap(expr);
    for (let hops = 0; value?.type === "Identifier" && hops < 8; hops++) {
      const init = consts.get(value.name);
      value = init === undefined ? undefined : unwrap(init);
    }
    return value;
  };
  const call = defineCallOf(program);
  return resolve(call === undefined ? writtenDefaultExport(program)?.expr : call.argument);
}

/**
 * Whether `options` is the literal `{ bundled: true }`, the one form the plugins and the check read:
 * anything else (a variable, `false`, another key) is not known before the code runs.
 */
export function isBundledOption(options: Argument): boolean {
  if (options.type !== "ObjectExpression" || options.properties.length !== 1) return false;
  const [property] = options.properties;
  return (
    property?.type === "Property" &&
    !property.computed &&
    ((property.key.type === "Identifier" && property.key.name === "bundled") ||
      (property.key.type === "Literal" && property.key.value === "bundled")) &&
    property.value.type === "Literal" &&
    property.value.value === true
  );
}

/** What a catalog module's source makes it: a namespace, one that is bundled, or neither. */
export type NamespaceKind = "namespace" | "bundled" | undefined;

/**
 * {@link isNamespaceProgram} on a module's source, with whether the namespace is bundled
 * (`defineMessages({ ... }, { bundled: true })`).
 *
 * @param code - The module's source.
 * @param file - Its file name.
 * @returns Its kind.
 */
export function namespaceKind(code: string, file = "module.ts"): NamespaceKind {
  if (!MENTIONS_RE.test(code)) return undefined;
  const name = MODULE_EXT_RE.test(file) ? file : `${file}.ts`;
  if (parseGateProblem(code, name) !== undefined) return undefined;
  const parsed = parseSync(name, code, { lang: name.endsWith("x") ? "tsx" : "ts" });
  if (parsed.errors.length > 0 || !isNamespaceProgram(parsed.program)) return undefined;
  const options = defineCallOf(parsed.program)?.options;
  return options !== undefined && isBundledOption(options) ? "bundled" : "namespace";
}

/** Local names `TranslationOf` is imported as from `@typedintl/core`. */
const translationOfNames = (program: Program): Set<string> => importedAs(program, TRANSLATION_OF);

/** Local names `name` is imported as from `from` (`@typedintl/core`). */
export function importedAs(program: Program, name: string, from: string = CORE): Set<string> {
  const names = new Set<string>();
  for (const stmt of program.body) {
    if (stmt.type !== "ImportDeclaration" || stmt.source.value !== from) continue;
    for (const spec of stmt.specifiers) {
      if (importedName(spec) === name) names.add(spec.local.name);
    }
  }
  return names;
}

/** The specifier a default import named `binding` comes from, and whether it imports a type. */
function defaultImportOf(
  program: Program,
  binding: string,
): { readonly specifier: string; readonly typeOnly: boolean } | undefined {
  for (const stmt of program.body) {
    if (stmt.type !== "ImportDeclaration") continue;
    for (const spec of stmt.specifiers) {
      if (spec.type === "ImportDefaultSpecifier" && spec.local.name === binding) {
        return { specifier: stmt.source.value, typeOnly: stmt.importKind === "type" };
      }
    }
  }
  return undefined;
}

/**
 * How a language file departs from the form its role gives it (empty when it has it). The main
 * language default-exports `defineMessages({ ... })` with no check (checking it against itself
 * is circular); every other language default-exports its words as a plain object,
 * `{ ... } satisfies TranslationOf<typeof ns>`, `ns` a type import of `specifier`.
 *
 * @param program - The parsed file.
 * @param role - Whether it is the main language, and the namespace's specifier.
 * @returns The problems.
 */
export function languageFileProblems(
  program: Program,
  role: { readonly main: boolean; readonly specifier: string },
): FormProblem[] {
  const shape = languageFileShape(program);
  const { at } = shape;
  const problems: FormProblem[] = [];
  if (role.main) {
    if (!shape.defines) {
      problems.push({
        kind: "define-missing",
        at,
        message: "does not default-export defineMessages({ ... }) from @typedintl/core",
      });
    }
    if (shape.checkedAgainst !== undefined) {
      problems.push({
        kind: "check-circular",
        at,
        message:
          "is the main language, which the others are checked against: it carries no `satisfies TranslationOf` (checking it against itself is circular)",
      });
    }
    const options = defineCallOf(program)?.options;
    if (options !== undefined && !isBundledOption(options)) {
      problems.push({
        kind: "options-unread",
        at: options.start,
        message:
          "gives defineMessages options that cannot be read from the source: write them as `{ bundled: true }`, or leave them out (anything else is read as a namespace that loads)",
      });
    }
    return problems;
  }
  if (shape.defines) {
    problems.push({
      kind: "define-extra",
      at,
      message:
        "calls defineMessages, which only the main language's file does: it default-exports its words as a plain object",
    });
  }
  if (shape.checkedAgainst === undefined) {
    problems.push({
      kind: "check-missing",
      at,
      message: `lacks \`satisfies TranslationOf<typeof ns>\` with \`import type ns from "${role.specifier}"\``,
    });
  } else if (shape.checkedAgainst.specifier === role.specifier) {
    if (!shape.checkedAgainst.typeOnly) {
      const { binding } = shape.checkedAgainst;
      problems.push({
        kind: "check-value-import",
        at,
        message: `imports ${binding} as a value: write \`import type ${binding} from "${role.specifier}"\` (a value import puts the main language's words and the runtime into this language's words)`,
      });
    }
  } else {
    problems.push({
      kind: "check-wrong",
      at,
      message: `is checked against ${JSON.stringify(shape.checkedAgainst.specifier ?? shape.checkedAgainst.binding)}, not its namespace "${role.specifier}"`,
    });
  }
  return problems;
}

// ── What a language file holds besides its words ────────────────────────────

/**
 * What the static reading of a language file skipped: values only running it gives, and keys that
 * reach an object's prototype (as `programCatalog` collects them).
 */
export interface UnreadWords {
  readonly unresolved: readonly {
    readonly reason: string;
    readonly line: number;
    readonly column: number;
  }[];
  readonly unsafeKeys: readonly {
    readonly key: string;
    readonly line: number;
    readonly column: number;
    readonly tooDeep?: true | undefined;
  }[];
  /** Values that are not words: code, literals that are not strings, constants in a cycle. */
  readonly notWords: readonly {
    readonly kind: "code" | "literal" | "cycle";
    readonly what: string;
    readonly line: number;
    readonly column: number;
  }[];
}

const HOLDS = "a language file holds imports, constants, types and its default export";
const WORDS_ONLY = "it writes its words inline in the default export (wordsOnly)";

/** Statements that hold no code. */
const NO_CODE: ReadonlySet<string> = new Set([
  "ImportDeclaration",
  "ExportDefaultDeclaration",
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSDeclareFunction",
  "EmptyStatement",
]);
/** Declarations that run, by what they are. */
const CODE_DECLARATIONS: Readonly<Record<string, string>> = {
  TSModuleDeclaration: "a namespace",
  TSEnumDeclaration: "an enum",
  ClassDeclaration: "a class",
  FunctionDeclaration: "a function",
};

type NamedDeclaration = NonNullable<
  Extract<Statement, { type: "ExportNamedDeclaration" }>["declaration"]
>;

/** What a statement that holds code is (`a function`), or `undefined` for one that holds none. */
function codeIn(stmt: Statement | NamedDeclaration): string | undefined {
  // `import "x"` runs the module for what it does, not for a value.
  if (stmt.type === "ImportDeclaration" && stmt.specifiers.length === 0) {
    return stmt.importKind === "type" ? undefined : "a side-effect import";
  }
  if (NO_CODE.has(stmt.type)) return undefined;
  if ("declare" in stmt && stmt.declare) return undefined;
  const declared = CODE_DECLARATIONS[stmt.type];
  if (declared !== undefined) return declared;
  if (stmt.type === "VariableDeclaration") {
    if (stmt.kind !== "const") return `a \`${stmt.kind}\` declaration`;
    // Destructuring runs defaults, computed keys and getters; words never need it.
    return stmt.declarations.every((decl) => decl.id.type === "Identifier")
      ? undefined
      : "a destructuring `const`";
  }
  if (stmt.type === "ExportNamedDeclaration" || stmt.type === "ExportAllDeclaration") {
    return exportCodeIn(stmt);
  }
  if (stmt.type === "ExpressionStatement") {
    return stmt.directive === null ? "an expression statement" : undefined;
  }
  return `a statement (${stmt.type})`;
}

/** What code an export holds: its declaration's, or a re-export's. */
function exportCodeIn(
  stmt: Extract<Statement, { type: "ExportNamedDeclaration" | "ExportAllDeclaration" }>,
): string | undefined {
  if (stmt.type === "ExportAllDeclaration") {
    return stmt.exportKind === "type" ? undefined : "a re-export";
  }
  if (stmt.declaration !== null) return codeIn(stmt.declaration);
  return stmt.source !== null && stmt.exportKind !== "type" ? "a re-export" : undefined;
}

/** What a statement that holds no code is, under `wordsOnly` (`a type`). */
function declarationIn(stmt: Statement | NamedDeclaration): string {
  if (stmt.type === "VariableDeclaration") return "a `const` declaration";
  if (stmt.type === "ExportNamedDeclaration") {
    return stmt.declaration === null ? "an export" : declarationIn(stmt.declaration);
  }
  return stmt.type === "TSTypeAliasDeclaration" || stmt.type === "TSInterfaceDeclaration"
    ? "a type"
    : "a declaration";
}

/** Whether an import brings in a value other than `defineMessages` from `@typedintl/core`. */
function importsValue(stmt: ImportDeclaration): boolean {
  if (stmt.importKind === "type") return false;
  return stmt.specifiers.some(
    (spec) =>
      (spec.type !== "ImportSpecifier" || spec.importKind !== "type") &&
      (stmt.source.value !== CORE || importedName(spec) !== DEFINE_MESSAGES),
  );
}

const spreadAt = (at: number): FormProblem => ({
  kind: "spread",
  at,
  message: `spreads words in: ${WORDS_ONLY}`,
});

/** The expressions a default export's words hold, with each spread recorded in `out`. */
function partsOf(expr: Expression, out: FormProblem[]): Expression[] {
  if (expr.type === "CallExpression") {
    return expr.arguments.flatMap((arg) => (arg.type === "SpreadElement" ? [] : [arg]));
  }
  if (expr.type === "ArrayExpression") {
    return expr.elements.flatMap((item) => {
      if (item?.type === "SpreadElement") out.push(spreadAt(item.start));
      return item === null || item.type === "SpreadElement" ? [] : [item];
    });
  }
  if (expr.type !== "ObjectExpression") return [];
  return expr.properties.flatMap((prop) => {
    if (prop.type === "SpreadElement") out.push(spreadAt(prop.start));
    return prop.type === "SpreadElement" ? [] : [prop.value];
  });
}

/** The spreads and `as const` casts in the words a default export writes, into `out`. */
function inlineProblems(expr: Expression, out: FormProblem[], depth = 0): void {
  if (depth > MAX_INLINE_DEPTH) return;
  if (expr.type === "TSAsExpression") {
    const type = expr.typeAnnotation;
    if (
      type.type === "TSTypeReference" &&
      type.typeName.type === "Identifier" &&
      type.typeName.name === "const"
    ) {
      out.push({
        kind: "as-const",
        at: type.start,
        message:
          "marks its words `as const`: defineMessages keeps their literal types, and a translation is checked against them (wordsOnly)",
      });
    }
  }
  if (
    expr.type === "TSAsExpression" ||
    expr.type === "TSSatisfiesExpression" ||
    expr.type === "ParenthesizedExpression" ||
    expr.type === "TSNonNullExpression"
  ) {
    inlineProblems(expr.expression, out, depth + 1);
    return;
  }
  for (const part of partsOf(expr, out)) inlineProblems(part, out, depth + 1);
}

const MAX_INLINE_DEPTH = 64;

/** What a statement holds besides imports, types and the words, under `wordsOnly`. */
function wordsOnlyProblems(stmt: Statement, out: FormProblem[]): void {
  if (stmt.type === "ImportDeclaration") {
    if (!importsValue(stmt)) return;
    out.push({
      kind: "value-import",
      at: stmt.start,
      message: `imports "${stmt.source.value}" as a value: a language file imports only types and defineMessages from @typedintl/core (wordsOnly)`,
    });
  } else if (stmt.type === "ExportDefaultDeclaration") {
    if (isExpression(stmt.declaration)) inlineProblems(stmt.declaration, out);
  } else if (stmt.type !== "EmptyStatement") {
    out.push({
      kind: "not-inline",
      at: stmt.start,
      message: `has a statement besides its imports and default export (${declarationIn(stmt)}): ${WORDS_ONLY}`,
    });
  }
}

const isExpression = (
  decl: Extract<Statement, { type: "ExportDefaultDeclaration" }>["declaration"],
): decl is Expression =>
  decl.type !== "FunctionDeclaration" &&
  decl.type !== "ClassDeclaration" &&
  decl.type !== "TSInterfaceDeclaration" &&
  decl.type !== "TSDeclareFunction";

/** A value that is not words as a problem, or `undefined` when `wordsOnly` alone reports it. */
function notWordsProblem(
  { kind, what }: UnreadWords["notWords"][number],
  at: number,
  wordsOnly: boolean,
): FormProblem | undefined {
  if (kind === "code")
    return { kind: "runs", at, message: `holds code, not words (${what}): ${HOLDS}` };
  if (kind === "cycle") {
    return {
      kind: "value-unread",
      at,
      message: `holds a constant that refers to itself ("${what}"), which typedintl cannot read: its words are not checked. Write the words themselves`,
    };
  }
  if (!wordsOnly) return undefined;
  return {
    kind: "not-words",
    at,
    message: `holds ${what}, not words: a language file's values are strings, lists and objects of them (wordsOnly)`,
  };
}

/** The values only running the file gives, its prototype keys and what is not words, as problems. */
function unreadProblems(source: string, unread: UnreadWords, wordsOnly: boolean): FormProblem[] {
  const starts = buildLineStarts(source);
  const offset = (line: number, column: number): number => (starts[line - 1] ?? 0) + column - 1;
  const problems = new Map<number, FormProblem>();
  for (const value of unread.notWords) {
    const at = offset(value.line, value.column);
    const problem = notWordsProblem(value, at, wordsOnly);
    if (problem !== undefined) problems.set(at, problem);
  }
  for (const value of unread.unresolved) {
    const at = offset(value.line, value.column);
    problems.set(at, {
      kind: "value-unread",
      at,
      message: `holds a value typedintl cannot read without running the file (${value.reason}): its words are not checked. Write the words themselves`,
    });
  }
  const keys = unread.unsafeKeys.filter((unsafe) => unsafe.tooDeep !== true);
  return [
    ...problems.values(),
    ...keys.map(({ key, line, column }): FormProblem => ({
      kind: "prototype-key",
      at: offset(line, column),
      message: `has the key "${key}", which names a part of every object, not a word: rename it`,
    })),
  ];
}

/**
 * What a language file holds besides its words. Every language file holds its words and nothing
 * that runs: imports, constants, types and its default export, with no value `typedintl check`
 * cannot read without running the file and no key that reaches an object's prototype. Under
 * `wordsOnly` it holds only type imports, `defineMessages` from `@typedintl/core` and its words
 * written inline in the default export.
 *
 * @param program - The parsed file.
 * @param source - Its source.
 * @param options - `language-file-form`'s options.
 * @param unread - What reading its words statically skipped.
 * @returns Its problems, by where they start.
 */
export function languageFileWordProblems(
  program: Program,
  source: string,
  options: { readonly wordsOnly?: boolean | undefined },
  unread: UnreadWords,
): FormProblem[] {
  const problems: FormProblem[] = [];
  for (const stmt of program.body) {
    const code = codeIn(stmt);
    if (code !== undefined) {
      problems.push({
        kind: "runs",
        at: stmt.start,
        message: `holds code, not words (${code}): ${HOLDS}`,
      });
    } else if (options.wordsOnly === true) {
      wordsOnlyProblems(stmt, problems);
    }
  }
  problems.push(...unreadProblems(source, unread, options.wordsOnly === true));
  return problems.toSorted((first, second) => first.at - second.at);
}
