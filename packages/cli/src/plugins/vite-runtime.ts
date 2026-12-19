import { parseSync } from "oxc-parser";
import { WORDS_QUERY } from "./namespace-index.js";

// A words chunk that groups several namespaces hands each over as a module namespace object, built
// by a helper of Rolldown's runtime (`__exportAll`). Rolldown puts that helper in a chunk of its
// own (`rolldown-runtime-<hash>.js`) that every such words chunk imports, and Vite then lists it,
// with the words chunk itself, as the preload dependencies of each words import: a table of every
// grouped words chunk's URL (`__vite__mapDeps`) in the chunk that defines the namespaces, the
// entry's, which costs about as much as the loaders themselves. Rolldown has no option to keep the
// helper in each chunk that uses it, so the build does it: each words chunk gets its own copy of
// the runtime chunk (a few hundred bytes, evaluated once, on first use) and no longer imports it, so
// a words import has nothing to preload and the runtime chunk, once nothing imports it, is dropped.
// The code added around the copy is ES5, as Rolldown has already lowered the chunks to
// `build.target`. Rollup (Vite 6 and 7) writes namespace objects inline, and has no runtime chunk.

/** Rolldown's runtime module (`RUNTIME_MODULE_ID`). */
const RUNTIME_MODULE_ID = "\0rolldown/runtime.js";
const SOURCE_MAP_COMMENT_RE = /\n\/\/# sourceMappingURL=[^\n]*\n?$/u;
/** Any source map comment line: the runtime's names its own map, which is dropped with it. */
const SOURCE_MAP_LINE_RE = /^\/\/[#@] sourceMappingURL=[^\n]*$/gmu;

/** What this reads and changes of an output chunk. */
interface Chunk {
  readonly type: "chunk";
  readonly moduleIds: readonly string[];
  imports: string[];
  code: string;
}

type Bundle = Record<string, { readonly type: string }>;

const isChunk = (file: { readonly type: string }): file is Chunk =>
  file.type === "chunk" && "moduleIds" in file && "imports" in file && "code" in file;

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}

interface Specifier {
  readonly type: string;
  readonly local: { readonly name: string };
  readonly imported?: { readonly type: string; readonly name?: string };
  readonly exported?: { readonly type: string; readonly name?: string };
}

interface ModuleStatement extends Node {
  readonly source?: { readonly value: string } | null;
  readonly specifiers?: readonly Specifier[];
}

const bodyOf = (code: string): readonly ModuleStatement[] | undefined => {
  const { program, errors } = parseSync("chunk.js", code, { lang: "js", sourceType: "module" });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The parser's statements, read through the fields above
  return errors.length > 0 ? undefined : (program.body as unknown as readonly ModuleStatement[]);
};

/**
 * The runtime chunk's code as an expression evaluating to its exports by name, or `undefined` when
 * it is not only declarations and one `export { ... }`.
 */
function runtimeFactory(chunkCode: string): string | undefined {
  const code = chunkCode.replaceAll(SOURCE_MAP_LINE_RE, "");
  const body = bodyOf(code);
  if (body === undefined) return undefined;
  const exports = body.filter((statement) => statement.type.startsWith("Export"));
  const [statement] = exports;
  if (exports.length !== 1 || statement?.type !== "ExportNamedDeclaration") return undefined;
  if (statement.source != null || body.some((other) => other.type === "ImportDeclaration")) {
    return undefined;
  }
  const names: string[] = [];
  for (const specifier of statement.specifiers ?? []) {
    const exported = specifier.exported?.name;
    if (specifier.exported?.type !== "Identifier" || exported === undefined) return undefined;
    names.push(`${exported}:${specifier.local.name}`);
  }
  const before = code.slice(0, statement.start);
  const after = code.slice(statement.end);
  return `(function(){${before}return{${names.join(",")}}${after}\n})()`;
}

/** The file a relative import of `from` names, in the bundle's terms. */
const resolveImport = (from: string, specifier: string): string =>
  new URL(specifier, `file:///${from}`).pathname.slice(1);

/**
 * Inlines the runtime chunk into the words chunks that import it, then drops it when nothing else
 * does. The code of a words chunk keeps its offsets (the import is blanked, the copy appended), so
 * its source map stays right.
 *
 * @param bundle - The output bundle, in `generateBundle`.
 */
export function inlineRuntimeIntoWords(bundle: Bundle): void {
  const runtimes = new Map<string, string>();
  for (const [fileName, file] of Object.entries(bundle)) {
    if (!isChunk(file) || file.imports.length > 0) continue;
    if (file.moduleIds.length !== 1 || file.moduleIds[0] !== RUNTIME_MODULE_ID) continue;
    const factory = runtimeFactory(file.code);
    if (factory !== undefined) runtimes.set(fileName, factory);
  }
  if (runtimes.size === 0) return;
  for (const [fileName, file] of Object.entries(bundle)) {
    if (!isChunk(file) || !file.imports.some((imported) => runtimes.has(imported))) continue;
    if (!file.moduleIds.every((id) => id.includes(WORDS_QUERY))) continue;
    inlineInto(fileName, file, runtimes);
  }
  for (const fileName of runtimes.keys()) {
    const used = Object.values(bundle).some(
      (file) => isChunk(file) && file.imports.includes(fileName),
    );
    if (used) continue;
    // Removing an output file is how a plugin drops it (and its source map, when a file).
    delete bundle[fileName];
    delete bundle[`${fileName}.map`];
  }
}

/** A name for the `index`th runtime's getter that `code` does not use. */
function freeName(code: string, index: number): string {
  let name = `__typedintlRuntime${index}`;
  while (code.includes(name)) name = `_${name}`;
  return name;
}

/** Replaces `file`'s imports of runtime chunks with local copies. */
function inlineInto(fileName: string, file: Chunk, runtimes: ReadonlyMap<string, string>): void {
  const body = bodyOf(file.code);
  if (body === undefined) return;
  let code = file.code;
  const copies: string[] = [];
  /** The function that evaluates each runtime's copy once, by runtime chunk. */
  const getters = new Map<string, string>();
  const inlined = new Set<string>();
  for (const statement of body) {
    if (statement.type !== "ImportDeclaration" || statement.source == null) continue;
    const target = resolveImport(fileName, statement.source.value);
    const factory = runtimes.get(target);
    if (factory === undefined) continue;
    const functions: string[] = [];
    let getter = getters.get(target);
    if (getter === undefined) {
      getter = freeName(code, getters.size);
      getters.set(target, getter);
      functions.push(
        `var ${getter}$;function ${getter}(){return ${getter}$||(${getter}$=${factory})}`,
      );
    }
    for (const specifier of statement.specifiers ?? []) {
      const imported = specifier.imported?.name;
      if (specifier.type !== "ImportSpecifier" || imported === undefined) return;
      // Hoisted, so the chunk's code may call it before this point; the copy runs on first call.
      const local = specifier.local.name;
      functions.push(`function ${local}(){return ${getter}().${imported}.apply(this,arguments)}`);
    }
    copies.push(...functions);
    code = `${code.slice(0, statement.start)}${" ".repeat(statement.end - statement.start)}${code.slice(statement.end)}`;
    inlined.add(target);
  }
  if (inlined.size === 0) return;
  const comment = SOURCE_MAP_COMMENT_RE.exec(code);
  const end = comment === null ? code.length : comment.index;
  file.code = `${code.slice(0, end)}\n${copies.join("\n")}${code.slice(end)}`;
  file.imports = file.imports.filter((imported) => !inlined.has(imported));
}
