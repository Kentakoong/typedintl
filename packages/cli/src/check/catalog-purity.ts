import { parseSync, type Expression, type ObjectExpression, type Program } from "oxc-parser";
import type { ListedCatalogFile } from "../catalog/catalog.js";
import { buildLineStarts, offsetToLineCol } from "../catalog/json-source-map.js";
import type { CliConfig } from "../project/config.js";
import type { SourceProvider } from "../types.js";
import type { NamespaceFinding } from "./namespaces.js";

/**
 * `pure-catalog-module`: a catalog module holds data only, so importing one (in the app, its tests
 * or `check`) never runs code. Type imports, `defineMessages`/`variableList` from
 * `@typedintl/core`, and one default export of an object literal of text; and nothing else lives
 * in a catalog folder.
 */

const CODE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/u;
const GLOB_META_RE = /[*?{[]/u;
const LEADING_DOT_SLASH_RE = /^\.\//u;
/** The library helpers a catalog may call: they return their argument. */
const DATA_HELPERS: ReadonlySet<string> = new Set(["defineMessages", "variableList"]);
const LIBRARY = "@typedintl/core";
const PROTOTYPE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
/** Statements that declare types only. */
const TYPE_STATEMENTS: ReadonlySet<string> = new Set([
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "EmptyStatement",
]);

interface Problem {
  readonly at: number;
  readonly problem: string;
}

const unwrapParens = (expr: Expression): Expression =>
  expr.type === "ParenthesizedExpression" ? unwrapParens(expr.expression) : expr;

const isAsConst = (expr: Expression): boolean =>
  expr.type === "TSAsExpression" &&
  expr.typeAnnotation.type === "TSTypeReference" &&
  expr.typeAnnotation.typeName.type === "Identifier" &&
  expr.typeAnnotation.typeName.name === "const";

/** What a value of a catalog holds that is not text: nested objects and arrays are walked. */
function valueProblems(raw: Expression, out: Problem[]): void {
  const value = unwrapParens(raw);
  if (value.type === "Literal" && typeof value.value === "string") return;
  if (value.type === "TemplateLiteral") {
    if (value.expressions.length > 0) {
      out.push({ at: value.start, problem: "a template literal with a value in it" });
    }
    return;
  }
  if (value.type === "ObjectExpression") {
    objectProblems(value, out);
    return;
  }
  if (value.type === "ArrayExpression") {
    for (const element of value.elements) {
      if (element === null) continue;
      if (element.type === "SpreadElement") out.push({ at: element.start, problem: "a spread" });
      else valueProblems(element, out);
    }
    return;
  }
  if (isAsConst(value)) {
    out.push({ at: value.start, problem: "`as const` (defineMessages keeps literal types)" });
    return;
  }
  out.push({ at: value.start, problem: `a value that is not text (${value.type})` });
}

function objectProblems(object: ObjectExpression, out: Problem[]): void {
  for (const property of object.properties) {
    if (property.type === "SpreadElement") {
      out.push({ at: property.start, problem: "a spread" });
      continue;
    }
    const { key } = property;
    const plainKey =
      key.type === "Identifier" ||
      (key.type === "Literal" && (typeof key.value === "string" || typeof key.value === "number"));
    if (
      property.computed ||
      property.method ||
      property.shorthand ||
      property.kind !== "init" ||
      !plainKey
    ) {
      out.push({
        at: property.start,
        problem:
          "a key that is not a plain name or string (computed, a method, an accessor or shorthand)",
      });
      continue;
    }
    const name = key.type === "Identifier" ? key.name : String(key.value);
    if (PROTOTYPE_KEYS.has(name)) {
      out.push({ at: property.start, problem: `the key "${name}", which reaches the prototype` });
      continue;
    }
    valueProblems(property.value, out);
  }
}

/** `{ bundled: true }`, the one option of defineMessages. */
function isBundledOption(expr: Expression): boolean {
  if (expr.type !== "ObjectExpression" || expr.properties.length !== 1) return false;
  const [option] = expr.properties;
  return (
    option?.type === "Property" &&
    !option.computed &&
    option.key.type === "Identifier" &&
    option.key.name === "bundled" &&
    option.value.type === "Literal" &&
    option.value.value === true
  );
}

/** The problems of a default export: anything but text in an object literal, maybe wrapped. */
function exportProblems(raw: Expression, out: Problem[]): void {
  let value = unwrapParens(raw);
  if (value.type === "TSSatisfiesExpression") value = unwrapParens(value.expression);
  if (isAsConst(value) && value.type === "TSAsExpression") {
    out.push({ at: value.start, problem: "`as const` (defineMessages keeps literal types)" });
    value = unwrapParens(value.expression);
  }
  if (value.type === "CallExpression") {
    const callee = unwrapParens(value.callee);
    const [words, options, ...rest] = value.arguments;
    if (
      callee.type !== "Identifier" ||
      !DATA_HELPERS.has(callee.name) ||
      words === undefined ||
      words.type === "SpreadElement" ||
      rest.length > 0 ||
      (options !== undefined && (options.type === "SpreadElement" || !isBundledOption(options)))
    ) {
      out.push({
        at: value.start,
        problem:
          "a call other than defineMessages({ ... }) or variableList(...) with literal arguments",
      });
      return;
    }
    value = unwrapParens(words);
  }
  if (value.type === "ObjectExpression" || value.type === "ArrayExpression") {
    valueProblems(value, out);
    return;
  }
  out.push({
    at: value.start,
    problem:
      "a default export that is not an object literal (written in the export, not a named constant)",
  });
}

type Statement = Program["body"][number];

/** A value import other than the data helpers of the library. */
function importProblems(
  statement: Extract<Statement, { type: "ImportDeclaration" }>,
  out: Problem[],
): void {
  if (statement.importKind === "type") return;
  const allowed =
    statement.source.value === LIBRARY &&
    statement.specifiers.every(
      (spec) =>
        spec.type === "ImportSpecifier" &&
        (spec.importKind === "type" ||
          (spec.imported.type === "Identifier" && DATA_HELPERS.has(spec.imported.name))),
    );
  if (allowed) return;
  out.push({
    at: statement.start,
    problem: `a value import of "${statement.source.value}" (only type imports, and defineMessages or variableList from ${LIBRARY})`,
  });
}

/** A statement that declares or exports types only. */
const isTypeOnly = (statement: Statement): boolean =>
  TYPE_STATEMENTS.has(statement.type) ||
  (statement.type === "ExportNamedDeclaration" &&
    (statement.exportKind === "type" ||
      (statement.declaration != null && TYPE_STATEMENTS.has(statement.declaration.type))));

const isConstant = (statement: Statement): boolean =>
  statement.type === "VariableDeclaration" ||
  (statement.type === "ExportNamedDeclaration" &&
    statement.declaration?.type === "VariableDeclaration");

/** The problems of one statement; `true` when it is the default export. */
function statementProblems(statement: Statement, out: Problem[]): boolean {
  if (statement.type === "ImportDeclaration") {
    importProblems(statement, out);
    return false;
  }
  if (statement.type === "ExportDefaultDeclaration") {
    const { declaration } = statement;
    if (
      declaration.type === "FunctionDeclaration" ||
      declaration.type === "ClassDeclaration" ||
      declaration.type === "TSInterfaceDeclaration"
    ) {
      out.push({ at: statement.start, problem: "a default export of a function or class" });
    } else {
      exportProblems(declaration, out);
    }
    return true;
  }
  if (isTypeOnly(statement)) return false;
  out.push(
    isConstant(statement)
      ? {
          at: statement.start,
          problem: "a named constant (the default export holds its object literal itself)",
        }
      : { at: statement.start, problem: `a statement (${statement.type})` },
  );
  return false;
}

/**
 * What one catalog module holds besides its words, as `{ offset, problem }`.
 *
 * @param file - Path, for the parser's dialect.
 * @param code - Source.
 */
export function catalogModuleProblems(file: string, code: string): Problem[] {
  const parsed = parseSync(file, code, { lang: file.endsWith("x") ? "tsx" : "ts" });
  if (parsed.errors.length > 0) return [];
  const problems: Problem[] = [];
  let exported = false;
  for (const statement of parsed.program.body) {
    if (statementProblems(statement, problems)) exported = true;
  }
  if (!exported) problems.push({ at: 0, problem: "no default export of words" });
  return problems.toSorted((left, right) => left.at - right.at);
}

/** The fixed folder a glob starts with (`src/locales/` of `src/locales/**\/*.ts`). */
function globRoot(glob: string): string {
  const norm = glob.replaceAll("\\", "/").replace(LEADING_DOT_SLASH_RE, "");
  const wildcard = norm.search(GLOB_META_RE);
  const before = wildcard === -1 ? norm : norm.slice(0, wildcard);
  const slash = before.lastIndexOf("/");
  return slash === -1 ? "" : before.slice(0, slash + 1);
}

/**
 * `pure-catalog-module` findings: the problems of each code catalog module, and the files under a
 * catalog folder that are no catalog.
 */
export async function pureCatalogFindings(
  sources: SourceProvider,
  config: CliConfig,
  modules: readonly ListedCatalogFile[],
  catalogFiles: ReadonlySet<string>,
): Promise<NamespaceFinding[]> {
  const findings: NamespaceFinding[] = [];
  const codeModules = modules.filter((module) => CODE_EXT_RE.test(module.file));
  await Promise.all(
    codeModules.map(async (module) => {
      let code: string;
      try {
        code = await sources.readFile(module.file);
      } catch {
        return;
      }
      const starts = buildLineStarts(code);
      for (const { at, problem } of catalogModuleProblems(module.file, code)) {
        findings.push({
          rule: "pure-catalog-module",
          severity: "off",
          diagnostic: {
            file: module.file,
            ...offsetToLineCol(starts, at),
            message: `${module.file} holds ${problem}: a catalog module is data only (type imports, defineMessages, and one exported object literal of text).`,
          },
        });
      }
    }),
  );
  const globs = Array.isArray(config.catalogs)
    ? config.catalogs
    : Object.values(config.catalogs).flatMap((patterns) =>
        Array.isArray(patterns) ? patterns : [patterns],
      );
  const roots = [...new Set(globs.map((glob) => globRoot(glob)))].filter((root) => root.length > 0);
  if (roots.length > 0) {
    const inside = await sources.listFiles(
      roots.map((root) => `${root}**/*`),
      config.exclude,
    );
    for (const file of inside) {
      if (catalogFiles.has(file)) continue;
      findings.push({
        rule: "pure-catalog-module",
        severity: "off",
        diagnostic: {
          file,
          line: 1,
          column: 1,
          message: `${file} is in a catalog folder but is not a catalog: keep only catalog files there.`,
        },
      });
    }
  }
  return findings.toSorted((left, right) =>
    `${left.diagnostic.file ?? ""}:${String(left.diagnostic.line ?? 0).padStart(6, "0")}`.localeCompare(
      `${right.diagnostic.file ?? ""}:${String(right.diagnostic.line ?? 0).padStart(6, "0")}`,
    ),
  );
}
