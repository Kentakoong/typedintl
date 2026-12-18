import path from "node:path";
import { MagicString } from "magic-string";
import type {
  ExportDefaultDeclaration,
  ExportNamedDeclaration,
  Expression,
  Node,
  Program,
  VariableDeclarator,
} from "oxc-parser";
import { parse } from "./ast.js";
import {
  addImports,
  importsOf,
  referencedNames,
  removeImports,
  resolveRelative,
} from "./imports.js";
import { extensionStyle, relativeSpecifier } from "./names.js";
import type { NamespaceModule } from "./project.js";

const CORE = "@typedintl/core";
const IDENTIFIER_KEY_RE = /^(\s*)"([A-Za-z_$][\w$]*)":/gmu;
const NON_IDENTIFIER_RE = /[^\w$]/gu;
const LEADING_DIGIT_RE = /^\d/u;

/** What converting one catalog file gave. */
export type CatalogResult =
  | { readonly kind: "unchanged" }
  | { readonly kind: "changed"; readonly content: string; readonly exportName?: string | undefined }
  | { readonly kind: "problem"; readonly message: string };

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

/**
 * The export a catalog module holds its words in, as the 0.3 runtime read it: the default export,
 * else the export named like its namespace, else its only `const` export.
 */
function findExport(program: Program, namespace: string): FoundExport | undefined {
  for (const statement of program.body) {
    if (statement.type !== "ExportDefaultDeclaration") continue;
    const value = statement.declaration;
    if (value.type.endsWith("Declaration") || value.type === "TSInterfaceDeclaration")
      return undefined;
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

/** `expr` without `as const` and `satisfies LocaleShape<…>` around it (other wrappers stay). */
function strip(expr: Expression): { readonly inner: Expression; readonly hadShape: boolean } {
  let current = expr;
  let hadShape = false;
  for (;;) {
    if (current.type === "TSAsExpression" && isConstType(current.typeAnnotation)) {
      current = current.expression;
    } else if (current.type === "TSSatisfiesExpression" && isLocaleShape(current.typeAnnotation)) {
      hadShape = true;
      current = current.expression;
    } else if (current.type === "ParenthesizedExpression") {
      current = current.expression;
    } else {
      return { inner: current, hadShape };
    }
  }
}

const isConstType = (node: Node): boolean =>
  node.type === "TSTypeReference" &&
  node.typeName.type === "Identifier" &&
  node.typeName.name === "const";

const isLocaleShape = (node: Node | null | undefined): boolean =>
  node?.type === "TSTypeReference" &&
  node.typeName.type === "Identifier" &&
  node.typeName.name === "LocaleShape";

/** Whether `name` is read anywhere in the module outside `statement`. */
function readElsewhere(program: Program, statement: Node, name: string): boolean {
  return referencedNames(program, [[statement.start, statement.end]]).has(name);
}

/** Whether the module already default-exports `defineMessages(…)` imported from the core. */
function isDefined(program: Program): boolean {
  const imported = importsOf(program).some(
    (declaration) =>
      declaration.source.value === CORE &&
      declaration.specifiers.some(
        (specifier) =>
          specifier.type === "ImportSpecifier" && specifier.local.name === "defineMessages",
      ),
  );
  const found = program.body.find((statement) => statement.type === "ExportDefaultDeclaration");
  const value = found?.declaration;
  return (
    imported &&
    value?.type === "CallExpression" &&
    value.callee.type === "Identifier" &&
    value.callee.name === "defineMessages"
  );
}

/**
 * Convert a default-locale catalog module to a namespace: its words exported as
 * `export default defineMessages({ … })`, without `as const`.
 *
 * @param file - The module (absolute).
 * @param code - Its source.
 * @param namespace - Its dotted namespace.
 * @returns The new source, and the named export it replaced (importers then import the default).
 */
export function convertDefaultModule(file: string, code: string, namespace: string): CatalogResult {
  const { program, ok } = parse(file, code);
  if (!ok) return { kind: "problem", message: "it does not parse; left as it is" };
  if (isDefined(program)) return { kind: "unchanged" };
  const found = findExport(program, namespace);
  if (found === undefined) {
    return {
      kind: "problem",
      message: "no default export or `export const` holds its words; left as it is",
    };
  }
  const edit = new MagicString(code);
  const { inner } = strip(found.value);
  const words = code.slice(inner.start, inner.end);
  let exportName: string | undefined;
  if (found.kind === "default") {
    edit.overwrite(found.value.start, found.value.end, `defineMessages(${words})`);
  } else {
    exportName = found.declarator.id.name;
    if (readElsewhere(program, found.statement, exportName)) {
      edit.remove(found.statement.start, found.declarator.start);
      edit.prependLeft(found.statement.start, "const ");
      edit.append(`\nexport default defineMessages(${exportName});\n`);
    } else {
      edit.overwrite(
        found.statement.start,
        found.statement.end,
        `export default defineMessages(${words});`,
      );
    }
  }
  addImports(
    edit,
    program,
    [],
    [{ specifier: CORE, names: [{ name: "defineMessages", type: false }] }],
  );
  return { kind: "changed", content: edit.toString(), exportName };
}

/** A TypeScript object literal for JSON words: as `JSON.stringify` prints it, keys unquoted. */
export function objectLiteral(value: unknown): string {
  return JSON.stringify(value, null, 2).replaceAll(IDENTIFIER_KEY_RE, "$1$2:");
}

/**
 * The `.ts` module a default-locale JSON catalog becomes: the same words in `defineMessages`.
 *
 * @param json - The JSON catalog's text.
 * @returns The module's source.
 */
export function jsonModule(json: string): string {
  const value: unknown = JSON.parse(json.startsWith("\uFEFF") ? json.slice(1) : json);
  return `import { defineMessages } from "${CORE}";\n\nexport default defineMessages(${objectLiteral(value)});\n`;
}

/** An identifier for the default locale's import in another locale's file (`en`, `zhHant`). */
function localeBinding(locale: string, taken: ReadonlySet<string>): string {
  let base = camelName(locale.toLowerCase()).replaceAll(NON_IDENTIFIER_RE, "");
  if (base.length === 0 || LEADING_DIGIT_RE.test(base)) base = `locale${base}`;
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix++) {
    if (!taken.has(`${base}${suffix}`)) return `${base}${suffix}`;
  }
}

/** The default import of `target` in the module, if it has one. */
function defaultImportOf(file: string, program: Program, target: string): string | undefined {
  for (const declaration of importsOf(program)) {
    if (resolveRelative(file, declaration.source.value) !== target) continue;
    const specifier = declaration.specifiers.find(
      (entry) => entry.type === "ImportDefaultSpecifier",
    );
    if (specifier !== undefined) return specifier.local.name;
  }
  return undefined;
}

/** Whether another locale's module is converted already: `export default … satisfies LocaleShape<typeof en>`. */
function isShaped(file: string, program: Program, target: string): boolean {
  const statement = program.body.find((entry) => entry.type === "ExportDefaultDeclaration");
  const value = statement?.declaration;
  if (value === undefined || namedConstExports(program).length > 0) return false;
  if (value.type === "CallExpression") return true;
  if (value.type !== "TSSatisfiesExpression" || !isLocaleShape(value.typeAnnotation)) return false;
  return defaultImportOf(file, program, target) !== undefined;
}

/**
 * Convert another locale's catalog module: `export default { … } satisfies LocaleShape<typeof en>`,
 * with `import type en from "<the default-locale module>"`. A value that is not an object literal
 * (`errorMessages(…)(…)`) is exported as it is.
 *
 * @param file - The module (absolute).
 * @param code - Its source.
 * @param module - Its namespace.
 * @returns The new source.
 */
export function convertLocaleModule(
  file: string,
  code: string,
  module: NamespaceModule,
): CatalogResult {
  const { program, ok } = parse(file, code);
  if (!ok) return { kind: "problem", message: "it does not parse; left as it is" };
  if (isShaped(file, program, module.target)) return { kind: "unchanged" };
  const found = findExport(program, module.namespace);
  if (found === undefined) {
    return { kind: "problem", message: "no default export or `export const` holds its words" };
  }
  if (found.kind === "named" && readElsewhere(program, found.statement, found.declarator.id.name)) {
    return { kind: "problem", message: `${found.declarator.id.name} is read in the module itself` };
  }
  const { inner, hadShape } = strip(found.value);
  const annotated =
    found.kind === "named" && isLocaleShape(found.declarator.id.typeAnnotation?.typeAnnotation);
  const shaped = inner.type === "ObjectExpression" || hadShape || annotated;
  // What the old export's types read goes with them; what its value reads stays.
  const kept = referencedNames(program, [
    [found.statement.start, inner.start],
    [inner.end, found.statement.end],
  ]);
  // LocaleShape stays imported when the new export reads it too.
  if (shaped) kept.add("LocaleShape");
  const unused = new Set([...importedNamesOf(program)].filter((name) => !kept.has(name)));
  const taken = new Set([...kept, ...declaredNames(program)]);
  const edit = new MagicString(code);
  removeImports(edit, code, program, unused);
  const words = code.slice(inner.start, inner.end);
  const defaultName = shaped ? localeBinding(module.owner.defaultLocale, taken) : undefined;
  edit.overwrite(
    found.statement.start,
    found.statement.end,
    defaultName === undefined
      ? `export default ${words};`
      : `export default ${words} satisfies LocaleShape<typeof ${defaultName}>;`,
  );
  if (defaultName !== undefined) {
    const specifiers = importsOf(program).map((declaration) => declaration.source.value);
    const specifier = relativeSpecifier(file, module.target, extensionStyle(specifiers));
    const remaining = withoutUnused(program, unused);
    addImports(
      edit,
      remaining,
      [{ specifier, defaultName, typeOnly: true }],
      [{ specifier: CORE, names: [{ name: "LocaleShape", type: true }] }],
    );
  }
  return { kind: "changed", content: edit.toString() };
}

/** Local names of the module's imports. */
function importedNamesOf(program: Program): Set<string> {
  const names = new Set<string>();
  for (const declaration of importsOf(program)) {
    for (const specifier of declaration.specifiers) names.add(specifier.local.name);
  }
  return names;
}

/** Names the module declares at its top level (not imports). */
function declaredNames(program: Program): Set<string> {
  const names = new Set<string>();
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

/**
 * The program as {@link addImports} should see it once the imports in `unused` are gone: a
 * declaration losing all its bindings is no place to add to or anchor on.
 */
function withoutUnused(program: Program, unused: ReadonlySet<string>): Program {
  const body = program.body.filter(
    (statement) =>
      statement.type !== "ImportDeclaration" ||
      statement.specifiers.length === 0 ||
      statement.specifiers.some((specifier) => !unused.has(specifier.local.name)),
  );
  return { ...program, body };
}

/** The `.ts` path a JSON default-locale module moves to, relative to `root`. */
export const relativeTarget = (root: string, file: string): string =>
  path.relative(root, file).replaceAll("\\", "/");
