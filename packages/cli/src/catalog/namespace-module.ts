import { parseSync, type Expression, type Program, type Statement } from "oxc-parser";

/**
 * A namespace's language files, read as code. The main language (the config's default locale)
 * default-exports `defineMessages({ ... })`, and code imports a namespace through the package's
 * `imports` entry (`#locales/checkout`), which resolves to that file. Every other language checks
 * its words against the main language's, in one statement:
 *
 * ```ts
 * // locales/checkout/en.ts (the main language)
 * import { defineMessages } from "@typedintl/core";
 *
 * export default defineMessages({ title: "Checkout" });
 *
 * // locales/checkout/th.ts
 * import { defineMessages, type TranslationOf } from "@typedintl/core";
 * import type checkout from "#locales/checkout";
 *
 * export default defineMessages({ title: "ชำระเงิน" }) satisfies TranslationOf<typeof checkout>;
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
      const imported = spec.imported.type === "Identifier" ? spec.imported.name : spec.imported.value;
      if (imported === DEFINE_MESSAGES) names.add(spec.local.name);
    }
  }
  return names;
}

/** Whether `expr` is a call of `defineMessages` (by one of `names`) with one plain argument. */
function isDefineCall(expr: Expression, names: ReadonlySet<string>): boolean {
  const node = unwrap(expr);
  if (node.type !== "CallExpression" || node.arguments.length !== 1) return false;
  const callee = unwrap(node.callee);
  return (
    callee.type === "Identifier" &&
    names.has(callee.name) &&
    node.arguments[0]?.type !== "SpreadElement"
  );
}

/** `const <name> = <init>` at the top level of the module, by name. */
function topLevelConsts(program: Program): Map<string, Expression> {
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
export function isNamespaceProgram(program: Program): boolean {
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
export function isNamespaceSource(code: string, file = "module.ts"): boolean {
  if (!MENTIONS_RE.test(code)) return false;
  const name = MODULE_EXT_RE.test(file) ? file : `${file}.ts`;
  const parsed = parseSync(name, code, { lang: name.endsWith("x") ? "tsx" : "ts" });
  if (parsed.errors.length > 0) return false;
  return isNamespaceProgram(parsed.program);
}

/** The binding a language file gives its namespace's type: the namespace's last segment. */
export function namespaceBinding(namespace: string): string {
  const last = namespace.split(".").at(-1) ?? namespace;
  const camel = last.replace(/[^A-Za-z0-9_$]+(.)?/gu, (_, next: string | undefined) =>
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
 * A language file in the form its role gives it: the main language's plain, every other one
 * checked against it.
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
    `import { ${DEFINE_MESSAGES}, type ${TRANSLATION_OF} } from "${CORE}";`,
    `import type ${of.binding} from ${JSON.stringify(of.specifier)};`,
    "",
    `export default ${DEFINE_MESSAGES}(${words}) satisfies ${TRANSLATION_OF}<typeof ${of.binding}>;`,
    "",
  ].join("\n");
}

/** A way a language file departs from the shared form. */
export interface FormProblem {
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
  /** The `TranslationOf<typeof x>` its export satisfies, if any: the type binding and its import. */
  readonly checkedAgainst:
    | { readonly binding: string; readonly specifier: string | undefined }
    | undefined;
  /** Where its default export starts (0 without one). */
  readonly at: number;
}

/**
 * How a language file is written: whether it default-exports `defineMessages(...)`, and the
 * namespace its export is checked against (`satisfies TranslationOf<typeof checkout>`), with the
 * specifier that namespace is imported from.
 *
 * @param program - The parsed file.
 * @returns Its shape.
 */
export function languageFileShape(program: Program): LanguageFileShape {
  const names = defineMessagesNames(program);
  let exported: Expression | undefined;
  let at = 0;
  for (const stmt of program.body) {
    if (stmt.type !== "ExportDefaultDeclaration") continue;
    at = stmt.start;
    const decl = stmt.declaration;
    if (
      decl.type !== "FunctionDeclaration" &&
      decl.type !== "ClassDeclaration" &&
      decl.type !== "TSInterfaceDeclaration" &&
      decl.type !== "TSDeclareFunction"
    ) {
      exported = decl;
    }
  }
  if (exported === undefined) return { defines: false, checkedAgainst: undefined, at };
  let checkedAgainst: LanguageFileShape["checkedAgainst"];
  let node = exported;
  while (node.type === "ParenthesizedExpression") node = node.expression;
  if (node.type === "TSSatisfiesExpression") {
    const type = node.typeAnnotation;
    const translationOf = translationOfNames(program);
    if (
      type.type === "TSTypeReference" &&
      type.typeName.type === "Identifier" &&
      translationOf.has(type.typeName.name)
    ) {
      const [argument] = type.typeArguments?.params ?? [];
      if (argument?.type === "TSTypeQuery" && argument.exprName.type === "Identifier") {
        const binding = argument.exprName.name;
        checkedAgainst = { binding, specifier: typeImportOf(program, binding) };
      }
    }
  }
  return { defines: isDefineCall(exported, names), checkedAgainst, at };
}

/** Local names `TranslationOf` is imported as from `@typedintl/core`. */
function translationOfNames(program: Program): Set<string> {
  const names = new Set<string>();
  for (const stmt of program.body) {
    if (stmt.type !== "ImportDeclaration" || stmt.source.value !== CORE) continue;
    for (const spec of stmt.specifiers) {
      if (importedName(spec) === TRANSLATION_OF) names.add(spec.local.name);
    }
  }
  return names;
}

/** The specifier a default import named `binding` comes from. */
function typeImportOf(program: Program, binding: string): string | undefined {
  for (const stmt of program.body) {
    if (stmt.type !== "ImportDeclaration") continue;
    for (const spec of stmt.specifiers) {
      if (spec.type === "ImportDefaultSpecifier" && spec.local.name === binding) {
        return stmt.source.value;
      }
    }
  }
  return undefined;
}

/**
 * How a language file departs from the form its role gives it (empty when it has it). The main
 * language default-exports `defineMessages({ ... })` with no check (checking it against itself
 * is circular); every other language default-exports
 * `defineMessages({ ... }) satisfies TranslationOf<typeof ns>`, `ns` a type import of `specifier`.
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
  const problems: FormProblem[] = [];
  if (!shape.defines) {
    problems.push({
      at: shape.at,
      message: "does not default-export defineMessages({ ... }) from @typedintl/core",
    });
  }
  if (role.main) {
    if (shape.checkedAgainst !== undefined) {
      problems.push({
        at: shape.at,
        message:
          "is the main language, which the others are checked against: it carries no `satisfies TranslationOf` (checking it against itself is circular)",
      });
    }
    return problems;
  }
  if (shape.checkedAgainst === undefined) {
    problems.push({
      at: shape.at,
      message: `lacks \`satisfies TranslationOf<typeof ns>\` with \`import type ns from "${role.specifier}"\``,
    });
  } else if (shape.checkedAgainst.specifier !== role.specifier) {
    problems.push({
      at: shape.at,
      message: `is checked against ${JSON.stringify(shape.checkedAgainst.specifier ?? shape.checkedAgainst.binding)}, not its namespace "${role.specifier}"`,
    });
  }
  return problems;
}
