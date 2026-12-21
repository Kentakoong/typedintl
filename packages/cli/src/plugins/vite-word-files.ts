import { createHash } from "node:crypto";
import path from "node:path";
import { MagicString } from "magic-string";
import { parseSync } from "oxc-parser";
import type { Environment, Plugin } from "vite";
import type { BuildSetup } from "../precompile/setup.js";
import { RUNTIME_SPECIFIER, TRUST_SPECIFIER } from "../precompile/transform.js";
import {
  INTERNAL_SPECIFIER,
  NAMESPACE_SPECIFIER,
  type NamespaceFiles,
  WORDS_QUERY,
} from "./namespace-index.js";
import type { WordsEntry } from "./vite-chunks.js";
import {
  type ServerBuilds,
  type ServerWordsHost,
  serverWords,
  type WorkerAssets,
} from "./vite-server-words.js";

export { chunksPlugin, type WordsEntry } from "./vite-chunks.js";

// In an app build, a namespace's words are not code. The client build writes them into words
// files, one JSON file per locale for the namespaces the same pages use
// (`assets/typedintl-<locale>-<hash>.json`), and a namespace's definition only names its file:
//
//   export default files("checkout", "typedintl-*-3fa9c2d1");
//
// The browser fetches the file of its locale. A server build with `serverWords: "client"` reads
// the same files at run time (see `readWordsWith` in `@typedintl/core/namespace`), so its code holds no
// words; so does a build for Cloudflare Workers by default (`"auto"`), from the Worker's static
// assets binding, with no code in the app. The hash is of the words of every locale in the file's group: one name per group, not one
// per locale, is what a definition costs.
//
// The words are read at build time: each words module (see vite-words.ts: a module that imports
// nothing) is loaded through the bundler, with every transform, and evaluated. A module that still
// imports something, or whose words are not plain data, stays code, loaded with `import()` as before.

/** The module whose default export defines a namespace from its words files. */
export const FILES_LOADER_ID = "\0typedintl-words-files";
/** Matches {@link FILES_LOADER_ID}. */
export const FILES_LOADER_RE = /^\0typedintl-words-files$/u;
/** The module of a build's lists of words files (see `WordFiles.list`): a chunk of its own. */
const LISTS_ID = "\0typedintl-words-lists";
/** The module of a build's groups of words files, which the code that names them imports. */
export const GROUPS_ID = "\0typedintl-words-groups";
const LISTS_RE = /^\0typedintl-words-(?:lists|groups)$/u;

/** Stands for the words folder as the chunk holding the loader reaches it, until chunks render. */
const DIR_TOKEN = "__typedintl_words_dir__";
/** Stands for the file stem of a namespace's group, until the module graph is complete. */
const tokenOf = (define: string): string =>
  `__typedintl_words_${createHash("sha256").update(define).digest("hex").slice(0, 12)}__`;
const TOKEN_RE = /__typedintl_words_(?:dir|[\da-f]{12})__/gu;
/** What stands for every list of a build (see `WordFiles.list`), in the module of the lists. */
const LISTS_TOKEN = tokenOf("lists");

const TRUSTED_EXPORT = "__typedintl_trusted";
const COMPILED_EXPORT = "__typedintl_compiled";

/** A words module, evaluated at build time. */
interface Evaluated {
  readonly words: Record<string, unknown>;
  /** Whether the build verified its keys (the catalog transform marked it trusted). */
  readonly trusted: boolean;
  /** Its `registerCompiled` arguments. */
  readonly compiled: readonly (readonly [payload: unknown, version: number])[];
}

/** A namespace whose words, in some locales, go into words files. */
interface Member {
  readonly id: string;
  readonly token: string;
  readonly locales: ReadonlyMap<string, Evaluated>;
  /** Whether every locale of the app has its words in a file: the namespace has no other loader. */
  readonly whole: boolean;
}

/** The words files of a client build. */
export interface BuiltWords {
  /** File name → its JSON. */
  readonly files: ReadonlyMap<string, string>;
  /** Namespace id → its files. */
  readonly words: Readonly<Record<string, WordsEntry>>;
  /** A definition's token → the stem that replaces it. */
  readonly stems: ReadonlyMap<string, string>;
}

/** What the grouping reads of a module (see `entryPointsOf`). */
type EntryPointsOf = (define: string) => readonly string[];

/** What evaluating a words module needs of a plugin context. */
export interface LoadContext {
  load(options: { id: string }): Promise<{ readonly code: string | null }>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` is what JSON holds as it is (no function, `undefined`, date or class instance). */
function isData(value: unknown, depth = 0): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || depth > 64) return false;
  if (Array.isArray(value)) return value.every((item) => isData(item, depth + 1));
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.values(value).every((item) => isData(item, depth + 1));
}

/** Whether the code imports or re-exports another module (it could not be evaluated alone). */
function importsModules(code: string): boolean {
  const { module, errors } = parseSync("words.js", code, { lang: "js" });
  if (errors.length > 0) return true;
  return (
    module.staticImports.length > 0 ||
    module.dynamicImports.length > 0 ||
    module.importMetas.length > 0 ||
    module.staticExports.some((statement) =>
      statement.entries.some((entry) => entry.moduleRequest !== null),
    )
  );
}

const isCompiledEntry = (entry: unknown): entry is readonly [unknown, number] =>
  Array.isArray(entry) && entry.length === 2 && typeof entry[1] === "number" && isData(entry[0]);

/**
 * Evaluates a words module's final code: plain data and nothing to import, or `undefined`.
 *
 * @param code - The module's code after every transform.
 * @returns Its words and what it hands over, or `undefined` when it must stay code.
 */
export async function evaluateWords(code: string): Promise<Evaluated | undefined> {
  if (importsModules(code)) return undefined;
  let module: unknown;
  try {
    module = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
  } catch {
    return undefined;
  }
  if (!isRecord(module)) return undefined;
  const words = module["default"];
  if (!isRecord(words) || !isData(words)) return undefined;
  const trusted = module[TRUSTED_EXPORT];
  const compiled = module[COMPILED_EXPORT];
  if (
    compiled !== undefined &&
    !(Array.isArray(compiled) && compiled.every((entry) => isCompiledEntry(entry)))
  ) {
    return undefined;
  }
  return {
    words,
    trusted: Array.isArray(trusted) && trusted.includes(words),
    compiled: Array.isArray(compiled) ? compiled.filter((entry) => isCompiledEntry(entry)) : [],
  };
}

/** The path of each message of a namespace's `words`, by its text (the first place it is at). */
function pathsOf(words: unknown): Map<string, (string | number)[]> {
  const paths = new Map<string, (string | number)[]>();
  const visit = (value: unknown, at: (string | number)[]): void => {
    if (typeof value === "string") {
      if (!paths.has(value)) paths.set(value, at);
    } else if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) visit(item, [...at, index]);
    } else if (isRecord(value)) {
      for (const key of Object.keys(value)) visit(value[key], [...at, key]);
    }
  };
  visit(words, []);
  return paths;
}

/**
 * A packed payload (`[template, message, ...]`) with each template that is a message of the words
 * named by its path there, when that is shorter: the file then holds the message once.
 */
function byPath(payload: unknown, paths: ReadonlyMap<string, (string | number)[]>): unknown {
  if (!Array.isArray(payload)) return payload;
  return payload.map((item: unknown, index) => {
    if (index % 2 !== 0 || typeof item !== "string") return item;
    const found = paths.get(item);
    return found !== undefined && JSON.stringify(found).length < JSON.stringify(item).length
      ? found
      : item;
  });
}

const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : Number(left > right);

/** The JSON of one locale's file of a group. */
function fileOf(members: readonly Member[], locale: string): string | undefined {
  const words: Record<string, unknown> = {};
  const unverified: string[] = [];
  const compiled: unknown[] = [];
  for (const member of members) {
    const found = member.locales.get(locale);
    if (found === undefined) continue;
    words[member.id] = found.words;
    if (!found.trusted) unverified.push(member.id);
    const paths = pathsOf(found.words);
    for (const [payload, version] of found.compiled) {
      compiled.push([byPath(payload, paths), version, member.id]);
    }
  }
  if (Object.keys(words).length === 0) return undefined;
  return JSON.stringify({
    w: words,
    ...(unverified.length > 0 ? { u: unverified } : {}),
    ...(compiled.length > 0 ? { c: compiled } : {}),
  });
}

/** The loader module of a client build: the browser fetches a file beside the chunks. */
function clientLoaderCode(locales: readonly string[], registers: boolean, named: boolean): string {
  const imports = [
    `import { trustedCatalog } from ${JSON.stringify(TRUST_SPECIFIER)};`,
    ...(registers
      ? [`import { registerCompiled } from ${JSON.stringify(RUNTIME_SPECIFIER)};`]
      : []),
  ];
  const fetched = [
    `  fetch(new URL(${JSON.stringify(DIR_TOKEN)} + file, import.meta.url)).then((response) =>`,
    '    response.ok ? response.json() : Promise.reject(new Error("[typedintl] " + file + ": " + response.status)))',
  ];
  const files = `wordsFiles(read, ${JSON.stringify(locales)}, trustedCatalog${registers ? ", registerCompiled" : ""})`;
  if (!named) {
    return [
      `import { wordsFiles } from ${JSON.stringify(NAMESPACE_SPECIFIER)};`,
      ...imports,
      "const read = (file) =>",
      ...fetched.slice(0, -1),
      `${fetched.at(-1) ?? ""};`,
      `export default /*#__PURE__*/ ${files};`,
    ].join("\n");
  }
  // A build that names words files (see `WordFiles.list`): the groups read a file through the
  // namespaces' own loader, which reads it once (`wordsFiles`).
  return [
    `import { wordsFiles } from ${JSON.stringify(NAMESPACE_SPECIFIER)};`,
    ...imports,
    "const read = (file) =>",
    ...fetched.slice(0, -1),
    `${fetched.at(-1) ?? ""};`,
    `const define = /*#__PURE__*/ ${files};`,
    "export default define;",
    "export const once = define.read;",
  ].join("\n");
}

/**
 * The module of a build's groups of words files (see `WordFiles.list`), which the code that names
 * them imports: the entry. The lists of names are a chunk of their own, fetched when the browser
 * is idle after the app started, or by the first group that loads before. Not part of the loader
 * module: the name of the lists' chunk changes with the words, and the runtime's chunk keeps its
 * own.
 */
const groupsCode = (locales: readonly string[]): string =>
  [
    `import { wordsGroups } from ${JSON.stringify(INTERNAL_SPECIFIER)};`,
    `import { once } from ${JSON.stringify(FILES_LOADER_ID)};`,
    "let lists;",
    "const listed = () =>",
    `  (lists ??= import(${JSON.stringify(LISTS_ID)}).then(`,
    "    (module) => module.default,",
    "    (error) => {",
    "      lists = undefined;",
    "      throw error;",
    "    },",
    "  ));",
    `export const group = /*#__PURE__*/ wordsGroups(once, ${JSON.stringify(locales)}, listed);`,
    // When the browser is idle. Safari has no `requestIdleCallback`: there a timer asks once the
    // app's own code has run, which is early, and costs one small request beside the app's.
    'if (typeof window !== "undefined") {',
    "  (window.requestIdleCallback ?? setTimeout)(() => listed().catch(() => undefined));",
    "}",
  ].join("\n");

/** The Workers runtime's module, whose `env` holds a Worker's bindings. */
export const WORKERS_SPECIFIER = "cloudflare:workers";
const WORKERS_SPECIFIER_RE = /^cloudflare:workers$/u;

/**
 * The loader module of a server build: it asks the reader the app set (`readWordsWith`); a
 * Worker's, when the app set none, its static assets binding.
 */
function serverLoaderCode(
  locales: readonly string[],
  registers: boolean,
  worker: WorkerAssets | undefined,
): string {
  // The Workers runtime's module is imported only when a file is read with no reader of the app's:
  // the build loads in Node too, for a test that sets one.
  const read =
    worker === undefined
      ? "serverWordsFile"
      : `workerWordsFile(() => import(${JSON.stringify(WORKERS_SPECIFIER)}), ${JSON.stringify(worker.binding)}, ${JSON.stringify(worker.base)})`;
  return [
    `import { ${worker === undefined ? "serverWordsFile, " : ""}sharedWordsLoad, wordsFiles } from ${JSON.stringify(NAMESPACE_SPECIFIER)};`,
    ...(worker === undefined
      ? []
      : [`import { workerWordsFile } from ${JSON.stringify(INTERNAL_SPECIFIER)};`]),
    `import { trustedCatalog } from ${JSON.stringify(TRUST_SPECIFIER)};`,
    ...(registers
      ? [`import { registerCompiled } from ${JSON.stringify(RUNTIME_SPECIFIER)};`]
      : []),
    `export default /*#__PURE__*/ wordsFiles(${read}, ${JSON.stringify(locales)}, trustedCatalog, ${registers ? "registerCompiled" : "undefined"}, sharedWordsLoad);`,
  ].join("\n");
}

/**
 * The code of the loader module.
 *
 * @param options - Whether the build is the client's, the app's locales, whether the build
 *   registers compiled messages, and, for a Worker, how it reads its static assets.
 * @returns The module's code.
 */
export const filesLoaderCode = (options: {
  readonly client: boolean;
  readonly locales: readonly string[];
  readonly registers: boolean;
  readonly worker?: WorkerAssets | undefined;
  /** Whether the client build names words files (see `WordFiles.list`). */
  readonly named?: boolean | undefined;
}): string =>
  options.client
    ? clientLoaderCode(options.locales, options.registers, options.named === true)
    : serverLoaderCode(options.locales, options.registers, options.worker);

/** What a definition is written from. */
export interface DefinitionOptions {
  readonly files: NamespaceFiles;
  /** The app's locales, which the loader module holds: a namespace with the same ones names none. */
  readonly appLocales: readonly string[];
  /** The stem, or what stands for it. */
  readonly stem: string;
  /** The locales whose words are in files. */
  readonly inFiles: readonly string[];
  /** The loaders of the other locales, as code (`{ de: () => import("...") }`), if any. */
  readonly rest: string | undefined;
  /** The imports that code needs. */
  readonly restImports: readonly string[];
}

/** The definition of a namespace whose words are in files. */
function definitionCode(options: DefinitionOptions): string {
  const { files, appLocales, stem, inFiles, rest, restImports } = options;
  const same =
    inFiles.length === appLocales.length && inFiles.every((locale) => appLocales.includes(locale));
  const args = [JSON.stringify(files.id), JSON.stringify(stem)];
  if (!same || rest !== undefined) args.push(same ? "undefined" : JSON.stringify(inFiles));
  if (rest !== undefined) args.push(rest);
  return [
    ...restImports,
    `import __typedintl_files from ${JSON.stringify(FILES_LOADER_ID)};`,
    `export default /*#__PURE__*/ __typedintl_files(${args.join(", ")});`,
  ].join("\n");
}

/** How the locales that stay code are written: their loaders, and the imports those need. */
export type RestCode = (
  locales: ReadonlyMap<string, string>,
) => { readonly code: string; readonly imports: readonly string[] } | undefined;

/**
 * The words files of the builds of one `typedintl()` plugin: the client build's members, and what
 * a definition is written as in either build.
 */
export class WordFiles {
  /** Client definitions whose words go into files, by the definition module's id. */
  private readonly members = new Map<string, Member>();
  private built: BuiltWords | undefined;
  /**
   * What stands for the stems of several definitions (see {@link WordFiles.list}), by token: the
   * definitions, and the modules whose code holds the token.
   */
  private readonly lists = new Map<
    string,
    { readonly defines: readonly string[]; readonly by: Set<string> }
  >();

  /**
   * What stands, until chunks render, for the words files of several namespaces: code that loads
   * them ahead names the files, not each namespace's definition, so the entry of an app holds no
   * definition of the namespaces only its lazy pages read.
   *
   * @param defines - The definition modules' ids, each loaded already.
   * @param by - The module whose code holds the list.
   * @returns The token (replaced by the list's place in the build's lists, see `wordsGroups`),
   *   and the definitions it does not stand for: those whose words are not all in files.
   */
  list(
    defines: readonly string[],
    by: string,
  ): {
    readonly token: string | undefined;
    readonly others: readonly string[];
  } {
    const listed = defines.filter((define) => this.members.get(define)?.whole === true);
    const others = defines.filter((define) => !listed.includes(define));
    if (listed.length === 0) return { token: undefined, others };
    const token = tokenOf(`list\0${listed.toSorted(byCodeUnit).join("\0")}`);
    const known = this.lists.get(token);
    if (known === undefined) this.lists.set(token, { defines: listed, by: new Set([by]) });
    else known.by.add(by);
    return { token, others };
  }

  /** A module's code is written again: what it listed before (`build --watch`) is not its lists. */
  unlist(by: string): void {
    for (const [token, list] of this.lists) {
      if (list.by.delete(by) && list.by.size === 0) this.lists.delete(token);
    }
  }

  /** A build starts: its files are grouped again once its module graph is complete. */
  start(): void {
    this.built = undefined;
  }

  /** A definition is written as code after all (its namespace became a bundled one). */
  forget(define: string): void {
    if (this.members.delete(define)) this.built = undefined;
  }

  /**
   * The client definition of a namespace: each locale whose words module evaluates to plain data
   * goes into the group's file, the others keep their `import()`.
   *
   * @param context - The plugin context, to load the words modules.
   * @param define - The definition module's id.
   * @param options - The namespace, each locale's words module id, and how the rest is written.
   * @returns The definition's code, or `undefined` when no locale's words can be a file.
   */
  async clientDefinition(
    context: LoadContext,
    define: string,
    options: {
      readonly files: NamespaceFiles;
      readonly appLocales: readonly string[];
      readonly wordsOf: (file: string) => string;
      readonly rest: RestCode;
    },
  ): Promise<string | undefined> {
    const { files, appLocales, wordsOf, rest } = options;
    const entries = [...files.locales];
    const evaluated = await Promise.all(
      entries.map(async ([, file]) => {
        const { code } = await context.load({ id: wordsOf(file) });
        return code === null ? undefined : evaluateWords(code);
      }),
    );
    const locales = new Map<string, Evaluated>();
    const others = new Map<string, string>();
    for (const [at, [locale, file]] of entries.entries()) {
      const found = evaluated[at];
      if (found === undefined) others.set(locale, file);
      else locales.set(locale, found);
    }
    this.built = undefined;
    if (locales.size === 0) {
      this.members.delete(define);
      return undefined;
    }
    const token = tokenOf(define);
    const whole = others.size === 0 && appLocales.every((locale) => locales.has(locale));
    this.members.set(define, { id: files.id, token, locales, whole });
    const restCode = others.size === 0 ? undefined : rest(others);
    return definitionCode({
      files,
      appLocales,
      stem: token,
      inFiles: [...locales.keys()],
      rest: restCode?.code,
      restImports: restCode?.imports ?? [],
    });
  }

  /**
   * The server definition of a namespace the client build wrote files of.
   *
   * @param options - The namespace, its files, and how the locales without one are written.
   * @returns The definition's code, or `undefined` when the client build has no file of it.
   */
  serverDefinition(options: {
    readonly files: NamespaceFiles;
    readonly appLocales: readonly string[];
    readonly entry: WordsEntry | undefined;
    readonly rest: RestCode;
  }): string | undefined {
    const { files, appLocales, entry, rest } = options;
    if (entry === undefined) return undefined;
    const inFiles = entry.locales.filter((locale) => files.locales.has(locale));
    if (inFiles.length === 0) return undefined;
    const others = new Map([...files.locales].filter(([locale]) => !inFiles.includes(locale)));
    const restCode = others.size === 0 ? undefined : rest(others);
    return definitionCode({
      files,
      appLocales,
      stem: entry.stem,
      inFiles,
      rest: restCode?.code,
      restImports: restCode?.imports ?? [],
    });
  }

  /**
   * The words files of the client build, once its module graph is complete: the members used by
   * the same entry points share a file per locale.
   *
   * @param entryPointsOf - The entry points whose code uses a definition.
   * @param inGraph - Whether a definition module is part of this build.
   * @param inBuild - Whether a module is part of this build.
   * @param dir - The folder the files go to, in the output folder (`assets`).
   * @returns The files, and each namespace's.
   */
  group(
    entryPointsOf: EntryPointsOf,
    inGraph: (define: string) => boolean,
    inBuild: (id: string) => boolean,
    dir: string,
  ): BuiltWords {
    if (this.built !== undefined) return this.built;
    const groups = new Map<string, Member[]>();
    for (const [define, member] of this.members) {
      if (!inGraph(define)) continue;
      const points = entryPointsOf(define);
      const key = points.length === 0 ? `\0${member.id}` : points.join("\n");
      const group = groups.get(key);
      if (group === undefined) groups.set(key, [member]);
      else group.push(member);
    }
    const files = new Map<string, string>();
    const words: Record<string, WordsEntry> = {};
    const stems = new Map<string, string>();
    const prefix = dir === "" ? "" : `${dir}/`;
    for (const group of groups.values()) {
      const members = group.toSorted((left, right) => byCodeUnit(left.id, right.id));
      const locales = [...new Set(members.flatMap((member) => [...member.locales.keys()]))];
      const hash = createHash("sha256");
      const sources = new Map<string, string>();
      for (const locale of locales.toSorted(byCodeUnit)) {
        const source = fileOf(members, locale);
        if (source === undefined) continue;
        sources.set(locale, source);
        hash.update(`${locale}\0${source}\0`);
      }
      // Named as a bundler names a hashed asset (`<name>-<hash>.<ext>`), which cache rules go by.
      const name = `typedintl-*-${hash.digest("hex").slice(0, 8)}`;
      for (const [locale, source] of sources)
        files.set(`${prefix}${name.replace("*", locale)}.json`, source);
      for (const member of members) {
        stems.set(member.token, name);
        words[member.id] = { stem: `${prefix}${name}`, locales: [...member.locales.keys()] };
      }
    }
    this.nameLists(stems, inBuild);
    this.built = { files, words, stems };
    return this.built;
  }

  /**
   * Adds to `stems` what each list's token becomes, its place among the lists, and what
   * {@link LISTS_TOKEN} becomes: every list a module of this build holds, the stems of its
   * definitions' files.
   */
  private nameLists(stems: Map<string, string>, inBuild: (id: string) => boolean): void {
    const lists: string[] = [];
    // In the tokens' order: the same build names the same lists the same.
    for (const [token, { defines, by }] of [...this.lists].toSorted(([left], [right]) =>
      byCodeUnit(left, right),
    )) {
      // A list only modules that left the build hold (a page deleted under `build --watch`).
      if (![...by].some((id) => inBuild(id))) continue;
      const names = new Set<string>();
      for (const define of defines) {
        const stem = stems.get(this.members.get(define)?.token ?? "");
        if (stem !== undefined) names.add(stem);
      }
      // The first stem whole, the others by their hash: `typedintl-*-3fa9c2d1,77b0c4e2`.
      const [first = "", ...rest] = [...names].toSorted(byCodeUnit);
      const shared = first.lastIndexOf("-") + 1;
      stems.set(token, String(lists.length));
      lists.push([first, ...rest.map((stem) => stem.slice(shared))].join(","));
    }
    stems.set(LISTS_TOKEN, lists.join("|"));
  }
}

/**
 * Replaces, in a rendered chunk, what stood for the words folder and for each definition's stem.
 *
 * @param code - The chunk's code.
 * @param chunk - The chunk's file name and the words folder, both in the output folder; the
 *   build's words files; and whether the build writes source maps.
 * @returns The new code and its map, or `null` when the chunk holds nothing to replace.
 */
export function renderTokens(
  code: string,
  chunk: {
    readonly file: string;
    readonly dir: string;
    readonly built: () => BuiltWords;
    readonly sourcemap: boolean;
  },
): { code: string; map: ReturnType<MagicString["generateMap"]> | null } | null {
  if (!code.includes("__typedintl_words_")) return null;
  const output = new MagicString(code);
  let replaced = false;
  for (const match of code.matchAll(TOKEN_RE)) {
    const [token] = match;
    let value: string | undefined;
    if (token === DIR_TOKEN) {
      const relative = path.posix.relative(path.posix.dirname(chunk.file), chunk.dir);
      value = relative === "" ? "" : `${relative}/`;
    } else {
      value = chunk.built().stems.get(token);
    }
    if (value === undefined) continue;
    output.overwrite(match.index, match.index + token.length, value);
    replaced = true;
  }
  if (!replaced) return null;
  return {
    code: output.toString(),
    map: chunk.sourcemap ? output.generateMap({ hires: "boundary" }) : null,
  };
}

/** What the words files read of the main plugin. */
export interface WordFilesHost extends ServerWordsHost {
  readonly ready: () => Promise<BuildSetup>;
  /** Whether a client build names words files (see `NamespaceIndex.namesFiles`). */
  readonly namesFiles: () => Promise<boolean>;
  /** Whether an environment's words register compiled messages. */
  readonly registers: (environment: Pick<Environment, "config">) => Promise<boolean>;
  /** The entry points whose code uses a definition (see `entryPointsOf` in vite-namespaces.ts). */
  readonly entryPointsOf: (
    define: string,
    getModuleInfo: (id: string) => ModuleLinks | null,
  ) => readonly string[];
}

/** What the grouping reads of a module. */
export interface ModuleLinks {
  readonly isEntry: boolean;
  readonly importers: readonly string[];
  readonly dynamicImporters: readonly string[];
}

/** What a definition's `load` hook passes: its context. */
interface DefinitionContext extends LoadContext {
  readonly environment: Environment;
  addWatchFile(file: string): void;
  warn(message: string): void;
  error(message: string): never;
}

/** What a hook of the client build passes, to group the words. */
interface GraphContext {
  readonly environment: Environment;
  getModuleInfo(id: string): unknown;
}

const isModuleLinks = (value: unknown): value is ModuleLinks =>
  isRecord(value) && Array.isArray(value["importers"]) && Array.isArray(value["dynamicImporters"]);

/** A locale's words under a URL of their own (see `WORDS_QUERY`). */
const wordsOf = (file: string): string => `${file}${WORDS_QUERY}`;

/** The loaders of the locales that stay code, through the words loader module `loaded`. */
const restThrough =
  (loaded: string): RestCode =>
  (locales) => ({
    imports: [`import __typedintl_loaded from ${JSON.stringify(loaded)};`],
    code: `/*#__PURE__*/ __typedintl_loaded({ ${[...locales]
      .map(
        ([locale, file]) =>
          `${JSON.stringify(locale)}: () => import(${JSON.stringify(wordsOf(file))})`,
      )
      .join(", ")} })`,
  });

/** The words files of an app build, and the plugin that writes them. */
export interface WordFilesPlugin {
  readonly plugin: Plugin;
  /**
   * A namespace's definition in a build, when its words are files: in the client build of an app
   * (not of a library, whose user bundles it again), and in a server build with
   * `serverWords: "client"` for the namespaces the client build wrote.
   */
  readonly definition: (
    context: DefinitionContext,
    define: string,
    files: NamespaceFiles,
    loaded: string,
  ) => Promise<string | undefined>;
  /** The words files of the client build being written, by namespace. */
  readonly words: (context: GraphContext) => Readonly<Record<string, WordsEntry>>;
  /** A definition is written as code after all (its namespace is a bundled one). */
  readonly forget: (define: string) => void;
  /**
   * In an app's client build, what code that loads namespaces ahead holds of them: an expression
   * for the words files of those that have one in every locale, and the definitions it still
   * imports (see {@link WordFiles.list}). Every definition is one elsewhere.
   */
  readonly listed: (
    context: LoadContext & { readonly environment: Environment },
    defines: readonly string[],
    by: string,
  ) => Promise<{ readonly token: string | undefined; readonly others: readonly string[] }>;
  /** A module's code is written again, in the build of `environment`: its lists are new ones. */
  readonly unlisted: (environment: Environment, by: string) => void;
}

/** The words folder of a build, in its output folder. */
const dirOf = (environment: Environment): string =>
  environment.config.build.assetsDir.replaceAll("\\", "/").replaceAll(/^\.?\/+|\/+$/gu, "");

/** An app's client build: not a library's, whose user bundles it again. */
const isClientApp = (environment: Environment): boolean =>
  environment.config.consumer === "client" && environment.config.build.lib === false;

/** The client build's words files, grouped by the entry points of its module graph. */
function groupIn(files: WordFiles, host: WordFilesHost, context: GraphContext): BuiltWords {
  const linksOf = (id: string): ModuleLinks | null => {
    const info = context.getModuleInfo(id);
    return isModuleLinks(info) ? info : null;
  };
  return files.group(
    (define) => host.entryPointsOf(define, linksOf),
    (define) => {
      const info = linksOf(define);
      return info !== null && info.importers.length + info.dynamicImporters.length > 0;
    },
    (id) => context.getModuleInfo(id) !== null,
    dirOf(context.environment),
  );
}

/** The hooks of the server builds: their order, and the check of a Worker's binding. */
function serverHooks(servers: ServerBuilds): Pick<Plugin, "buildApp" | "writeBundle"> {
  return {
    // The client before a server that reads its files (see `clientFirst`).
    buildApp: {
      order: "pre",
      handler(builder) {
        servers.clientFirst(builder);
        return Promise.resolve();
      },
    },
    // A Worker that reads its assets: the binding its resolved config names is that one.
    async writeBundle(_options, bundle) {
      if (this.environment.config.consumer !== "client") {
        await servers.checkBinding(this, bundle);
      }
    },
  };
}

/** The loader module, and the Workers runtime's module that a Worker's loader imports. */
function resolveLoader(
  source: string,
  importer: string | undefined,
): string | { id: string; external: true } | null {
  if (FILES_LOADER_RE.test(source) || LISTS_RE.test(source)) return source;
  return source === WORKERS_SPECIFIER && importer === FILES_LOADER_ID
    ? { id: source, external: true }
    : null;
}

/** {@link WordFilesPlugin.listed} and `unlisted`, of the words files `files`. */
const listsIn = (
  files: WordFiles,
  host: Pick<WordFilesHost, "namesFiles">,
): Pick<WordFilesPlugin, "listed" | "unlisted"> => ({
  listed: async (context, defines, by) => {
    if (!isClientApp(context.environment) || !(await host.namesFiles())) {
      return { token: undefined, others: defines };
    }
    // A definition says where its words are once it loaded.
    await Promise.all(defines.map((id) => context.load({ id })));
    return files.list(defines, by);
  },
  unlisted: (environment, by) => {
    if (isClientApp(environment)) files.unlist(by);
  },
});

/**
 * Writes the words of an app's namespaces into words files (see the top of this file).
 *
 * @param host - The main plugin's options and setup.
 * @returns The plugin, and how a definition is written.
 */
export function wordFilesPlugin(host: WordFilesHost): WordFilesPlugin {
  const files = new WordFiles();
  const servers = serverWords(host);
  const group = (context: GraphContext): BuiltWords => groupIn(files, host, context);
  return {
    words: (context) => (isClientApp(context.environment) ? group(context).words : {}),

    forget: (define) => {
      files.forget(define);
    },

    ...listsIn(files, host),

    async definition(context, define, namespace, loaded) {
      const { environment } = context;
      const rest = restThrough(loaded);
      if (environment.config.consumer !== "client") {
        const client = await servers.clientBuildFor(context);
        return (
          client &&
          files.serverDefinition({
            files: namespace,
            appLocales: (await host.ready()).config.locales ?? [],
            entry: client.words[namespace.id],
            rest,
          })
        );
      }
      if (!isClientApp(environment)) return undefined;
      for (const file of namespace.locales.values()) context.addWatchFile(file);
      return files.clientDefinition(context, define, {
        files: namespace,
        appLocales: (await host.ready()).config.locales ?? [],
        wordsOf,
        rest,
      });
    },

    plugin: {
      name: "typedintl:words-files",
      apply: "build",

      buildStart() {
        if (isClientApp(this.environment)) files.start();
      },

      ...serverHooks(servers),

      resolveId: {
        filter: { id: [FILES_LOADER_RE, LISTS_RE, WORKERS_SPECIFIER_RE] },
        handler: resolveLoader,
      },

      load: {
        filter: { id: [FILES_LOADER_RE, LISTS_RE] },
        async handler(id) {
          // Every list, once chunks render: `"typedintl-*-3fa9c2d1,77b0c4e2|typedintl-*-..."`.
          if (id === LISTS_ID) return `export default ${JSON.stringify(LISTS_TOKEN)}.split("|");`;
          if (id === GROUPS_ID) return groupsCode((await host.ready()).config.locales ?? []);
          if (!FILES_LOADER_RE.test(id)) return null;
          const client = this.environment.config.consumer === "client";
          const mode = client ? undefined : await servers.modeOf(this.environment);
          return filesLoaderCode({
            client,
            locales: (await host.ready()).config.locales ?? [],
            registers: await host.registers(this.environment),
            worker: mode?.worker,
            named: isClientApp(this.environment) && (await host.namesFiles()),
          });
        },
      },

      renderChunk(code, chunk) {
        if (!isClientApp(this.environment)) return null;
        return renderTokens(code, {
          file: chunk.fileName,
          dir: dirOf(this.environment),
          built: () => group(this),
          sourcemap: Boolean(this.environment.config.build.sourcemap),
        });
      },

      generateBundle(_options, bundle) {
        if (!isClientApp(this.environment)) return;
        for (const [fileName, source] of group(this).files) {
          if (!(fileName in bundle)) this.emitFile({ type: "asset", fileName, source });
        }
      },
    },
  };
}
