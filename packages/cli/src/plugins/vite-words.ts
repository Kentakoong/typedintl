import { MagicString } from "magic-string";
import { parseSync } from "oxc-parser";
import type { Environment, Plugin } from "vite";
import { RUNTIME_SPECIFIER, TRUST_SPECIFIER, cleanModuleId } from "../precompile/transform.js";
import { WORDS_QUERY } from "./namespace-index.js";

/**
 * A namespace's words, as its definition loads them (`<file>?typedintl-words`), import nothing.
 * Words chunks that import the runtime make the bundler split the runtime out of the entry into a
 * chunk of its own (Rolldown does not merge a common chunk that grouped chunks import, and
 * Rollup's `manualChunks` names it), one more file every page loads first. So a words module keeps
 * its words as plain data (the runtime reads `defineMessages(x)` and `x` alike) and hands over
 * what the catalog transform registers, the catalogs it marks trusted (`trustedCatalog(x)`) and
 * the compiled messages (`registerCompiled(...)`), as exports. The definition's loader passes each
 * loaded module through a words loader module, in the entry's runtime, which registers them before
 * the namespace reads the words. A module of any other shape is left as it is: it imports the
 * runtime, and works the same.
 */

/**
 * The module whose default export wraps a definition's loaders: each registers what its loaded
 * words module hands over before the namespace reads the words.
 */
export const WORDS_LOADER_ID = "\0typedintl-words-loader";
/** {@link WORDS_LOADER_ID} that also registers compiled messages (ICU precompilation). */
export const COMPILED_WORDS_LOADER_ID = "\0typedintl-words-loader-compiled";
/** Matches either words loader id. */
export const WORDS_LOADER_RE = /^\0typedintl-words-loader(?:-compiled)?$/u;

/** The exports of a words module holding the arguments of its registrations. */
const TRUSTED_EXPORT = "__typedintl_trusted";
const COMPILED_EXPORT = "__typedintl_compiled";

const WORDS_ID_RE = /[?&]typedintl-words(?:&|$)/u;
const CORE_SPECIFIER = "@typedintl/core";

/**
 * The code of a words loader module. Its default export wraps the loaders of a namespace, and
 * two more serve a bundled one. `bundled` registers what its modules hand over; where messages
 * are compiled, a module the plugin rewrote (it has one of the exports) is answered as its words
 * and what it registers, which is all a page needs to carry in its place (a module of another
 * shape registers as it evaluates, so a page cannot stand in for it). `later` wraps the loaders
 * of the locales a browser loads: each takes the module a page carried, where the page could
 * (without compiled messages, a browser that reads only those requests the file).
 */
function loaderCode(id: string): string {
  const compiled = id === COMPILED_WORDS_LOADER_ID;
  const carried = compiled ? `carried?.${COMPILED_EXPORT}` : "carried";
  return [
    `import { trustedCatalog } from ${JSON.stringify(TRUST_SPECIFIER)};`,
    ...(compiled ? [`import { registerCompiled } from ${JSON.stringify(RUNTIME_SPECIFIER)};`] : []),
    "const loaded = (module) => {",
    `  for (const words of module.${TRUSTED_EXPORT} ?? []) trustedCatalog(words);`,
    ...(compiled
      ? [
          `  for (const [payload, version] of module.${COMPILED_EXPORT} ?? []) registerCompiled(payload, version);`,
        ]
      : []),
    "  return module;",
    "};",
    "export const bundled = (modules) => {",
    ...(compiled
      ? [
          "  const out = {};",
          "  for (const locale of Object.keys(modules)) {",
          "    const module = loaded(modules[locale]);",
          `    const registers = module.${COMPILED_EXPORT} ?? (module.${TRUSTED_EXPORT} && []);`,
          `    out[locale] = registers ? { default: module.default, ${COMPILED_EXPORT}: registers } : module;`,
          "  }",
          "  return out;",
        ]
      : [
          "  for (const locale of Object.keys(modules)) loaded(modules[locale]);",
          "  return modules;",
        ]),
    "};",
    "export const later = (loaders) => {",
    "  const out = {};",
    "  for (const locale of Object.keys(loaders)) {",
    `    out[locale] = (carried) => (${carried} ? Promise.resolve(carried) : loaders[locale]()).then(loaded);`,
    "  }",
    "  return out;",
    "};",
    "export default (loaders) => {",
    "  const out = {};",
    "  for (const locale of Object.keys(loaders)) out[locale] = () => loaders[locale]().then(loaded);",
    "  return out;",
    "};",
  ].join("\n");
}

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}

interface Call extends Node {
  readonly arguments: readonly Node[];
}

/** Whether `node` is a call of the identifier `name`. */
function isCallOf(node: unknown, name: string | undefined): node is Call {
  if (name === undefined || typeof node !== "object" || node === null) return false;
  if (Reflect.get(node, "type") !== "CallExpression") return false;
  const callee: unknown = Reflect.get(node, "callee");
  return (
    typeof callee === "object" &&
    callee !== null &&
    Reflect.get(callee, "type") === "Identifier" &&
    Reflect.get(callee, "name") === name
  );
}

type Role = "define" | "trust" | "register";

/** What a words module may import, by specifier and imported name. */
function roleOf(source: string, imported: string | undefined, compiled: boolean): Role | undefined {
  if (source === CORE_SPECIFIER && imported === "defineMessages") return "define";
  if (source === TRUST_SPECIFIER && imported === "trustedCatalog") return "trust";
  if (compiled && source === RUNTIME_SPECIFIER && imported === "registerCompiled") {
    return "register";
  }
  return undefined;
}

type Program = ReturnType<typeof parseSync>["program"];

/**
 * Removes the module's imports: each binding's role (`undefined` for one that is not a words
 * module's, which the words must then not read, as TypeScript elides an import only types read),
 * or `null` for a side-effect import.
 */
function removeImports(
  program: Program,
  output: MagicString,
  compiled: boolean,
): Map<string, Role | undefined> | null {
  const locals = new Map<string, Role | undefined>();
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration") continue;
    if (statement.specifiers.length === 0) return null;
    for (const specifier of statement.specifiers) {
      const imported =
        specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier"
          ? specifier.imported.name
          : undefined;
      locals.set(specifier.local.name, roleOf(statement.source.value, imported, compiled));
    }
    output.remove(statement.start, statement.end);
  }
  return locals;
}

/** The registrations of a words module, by the export that hands them over. */
type Collected = Record<"trust" | "register", string[]>;

/**
 * Unwraps `defineMessages(x)` to `x`, and removes the registration statements, collecting their
 * arguments.
 */
function rewriteStatements(
  program: Program,
  output: MagicString,
  code: string,
  local: (role: Role) => string | undefined,
): Collected {
  const collected: Collected = { trust: [], register: [] };
  const define = local("define");
  const unwrap = (node: unknown): void => {
    if (!isCallOf(node, define)) return;
    // Its options are read from the source (see `namespaceKind`).
    const [words] = node.arguments;
    if (words === undefined || node.arguments.length > 2) return;
    output.remove(node.start, words.start);
    output.remove(words.end, node.end);
  };
  for (const statement of program.body) {
    if (statement.type === "ExportDefaultDeclaration") {
      unwrap(statement.declaration);
    } else if (statement.type === "VariableDeclaration") {
      for (const declarator of statement.declarations) unwrap(declarator.init);
    } else if (statement.type === "ExpressionStatement") {
      for (const role of ["trust", "register"] as const) {
        const call = statement.expression;
        if (!isCallOf(call, local(role))) continue;
        const args = call.arguments.map((arg) => code.slice(arg.start, arg.end));
        collected[role].push(role === "trust" ? args.join(", ") : `[${args.join(", ")}]`);
        output.remove(statement.start, statement.end);
      }
    }
  }
  return collected;
}

/** Whether the code still reads one of `names`. */
const readsAny = (code: string, names: Iterable<string>): boolean =>
  [...names].some((name) =>
    new RegExp(String.raw`(?<![\w$])${name.replaceAll("$", "\\$")}(?![\w$])`, "u").test(code),
  );

/**
 * The words module without imports, or `null` when its code has another shape.
 *
 * @param code - The module's JavaScript, after the catalog transform.
 * @param id - Its id.
 * @param compiled - Whether its definition's loader registers compiled messages.
 * @returns The new code and its source map.
 */
export function plainWords(
  code: string,
  id: string,
  compiled: boolean,
): { code: string; map: ReturnType<MagicString["generateMap"]> } | null {
  const { program, errors } = parseSync(`${cleanModuleId(id)}.js`, code, { lang: "js" });
  if (errors.length > 0) return null;
  const output = new MagicString(code);
  const locals = removeImports(program, output, compiled);
  if (locals === null) return null;
  const local = (role: Role): string | undefined =>
    [...locals].find(([, value]) => value === role)?.[0];
  const collected = rewriteStatements(program, output, code, local);
  // A binding of a removed import still read elsewhere: the module keeps its shape.
  if (readsAny(output.toString(), locals.keys())) return null;
  if (collected.trust.length > 0) {
    output.append(`\nexport const ${TRUSTED_EXPORT} = [${collected.trust.join(", ")}];\n`);
  }
  if (collected.register.length > 0) {
    output.append(`\nexport const ${COMPILED_EXPORT} = [${collected.register.join(", ")}];\n`);
  }
  return { code: output.toString(), map: output.generateMap({ hires: "boundary" }) };
}

/**
 * Rewrites the words modules namespace definitions load (see {@link plainWords}) and serves the
 * words loader modules.
 *
 * @param compiles - Whether the definitions of a project's namespaces, in an environment, register
 *   compiled messages (they then load through {@link COMPILED_WORDS_LOADER_ID}).
 * @returns The plugin.
 */
export function wordsPlugin(
  compiles: (environment: Pick<Environment, "config">, file: string) => Promise<boolean>,
): Plugin {
  return {
    name: "typedintl:words",
    enforce: "post",

    load: {
      filter: { id: WORDS_LOADER_RE },
      handler: (id) => (WORDS_LOADER_RE.test(id) ? loaderCode(id) : null),
    },

    transform: {
      filter: { id: WORDS_ID_RE },
      async handler(code, id) {
        if (!id.includes(WORDS_QUERY)) return null;
        return plainWords(code, id, await compiles(this.environment, cleanModuleId(id)));
      },
    },
  };
}
