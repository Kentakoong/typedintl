import { existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { MagicString, SourceMap, type DecodedSourceMap } from "magic-string";
import {
  extractJsonCatalog,
  extractModuleCatalog,
  type CatalogString,
  type ModuleCatalogExtraction,
  MAX_CATALOG_DEPTH,
  type UnsafeCatalogKey,
} from "../catalog/catalog.js";
import type { CliConfig } from "../project/config.js";
import { compileGlobs, matchesAnyGlob, realDirOf, realPathOf } from "../project/source-provider.js";
import {
  bundledCompiler,
  NEEDS_PARSE_RE,
  needsParse,
  type IcuCompiler,
  type PackInput,
  type RegistryPayload,
} from "./compiler.js";
import { defaultExportIsJson, isExportName, trustedExports } from "./json-module.js";
import { chooseRefs, DEFAULT_BINDING, refCandidates, refRoot, type RefCandidate } from "./refs.js";

export { bundledCompiler, type IcuCompiler, type PackInput, type RegistryPayload };

/** The specifier the plugins alias in application code. */
export const ICU_SPECIFIER = "@typedintl/core/syntax/icu";
/** Parser-free build with the same exports, reading IR from the registry. */
export const PRECOMPILED_SPECIFIER = "@typedintl/core/syntax/icu/precompiled";
/** Module that exports `registerCompiled`. */
export const RUNTIME_SPECIFIER = "@typedintl/core/syntax/icu/runtime";
/** Build-only module that exports `packCompiled`, the compact registry encoder. */
export const BUILD_SPECIFIER = "@typedintl/core/syntax/icu/build";
/** Module that exports `trustedCatalog` (and nothing else), which verified catalogs are marked by. */
export const TRUST_SPECIFIER = "@typedintl/core/trust";

const SUFFIX_RE = /[?#]/u;
/** Queries that still name the plain module: Vite's `?v=` / `?t=` cache busters and `?import`. */
const CACHE_BUSTER_RE = /^\?(?:[vt]=[\w.-]*|import)(?:&(?:[vt]=[\w.-]*|import))*$/u;
const NODE_MODULES_SEGMENT_RE = /(?:^|\/)node_modules\//u;
const LIBRARY_PREFIX_RE = /^\[typedintl\] /u;
const JS_EXT_RE = /\.([cm]?)js$/u;
/**
 * CommonJS catalogs: the transforms append ES `import`s, which a `module.exports` file cannot mix
 * with, so they are left alone (the setup reports them and keeps the ICU parser).
 */
const COMMONJS_EXT_RE = /\.cjs$/u;
const BARREL_RE = /(?:^|\/)index\.[cm]?[jt]sx?$/u;
const MODULE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const;
/**
 * IR cache bound: templates are few per app, but a dev server lives long. Least recently used
 * entries go first, so a project past the bound keeps its hot templates.
 */
const MAX_CACHED = 20_000;
/** Per-module result cache bound (client, SSR and edge builds transform the same modules). */
const MAX_CACHED_MODULES = 1000;
/** The binding `transformJsonCatalog` declares for the JSON value of a module it creates. */
const JSON_BINDING = "__typedintl_json";

/** A catalog message that is not valid ICU, with its position in the catalog module. */
export class CatalogTransformError extends Error {
  /** Catalog file (absolute, as given to the transform). */
  readonly file: string;
  /** 1-based line of the message. */
  readonly line: number;
  /** 1-based column of the message. */
  readonly column: number;
  /** The invalid template. */
  readonly template: string;

  /**
   * @param file - Catalog file.
   * @param loc - Position of the message literal.
   * @param template - The template.
   * @param reason - Parser message.
   */
  constructor(
    file: string,
    loc: { readonly line: number; readonly column: number; readonly label: string },
    template: string,
    reason: string,
  ) {
    super(`[typedintl] Invalid ICU message at ${loc.label}:${loc.line}:${loc.column}: ${reason}`);
    this.name = "CatalogTransformError";
    this.file = file;
    this.line = loc.line;
    this.column = loc.column;
    this.template = template;
  }
}

/**
 * A catalog key named `__proto__`, `constructor` or `prototype`, or an object nested deeper than the
 * runtime's limit (`MAX_CATALOG_DEPTH`), refused at build time in every catalog the plugins see,
 * whatever the syntax and whether they precompile: the runtime drops such a key from a loaded
 * catalog (and refuses a trusted catalog holding one in development), and the plugins mark the
 * catalogs they verified as trusted (stored without the runtime key scan).
 */
export class UnsafeCatalogKeyError extends CatalogTransformError {
  /** The refused key. */
  readonly key: string;

  /**
   * @param file - Catalog file.
   * @param loc - Position of the key (of its value in JSON).
   * @param key - The key.
   * @param tooDeep - Whether the key holds an object nested too deep (else its name is unsafe).
   */
  constructor(
    file: string,
    loc: { readonly line: number; readonly column: number; readonly label: string },
    key: string,
    tooDeep = false,
  ) {
    super(file, loc, key, "");
    this.name = "UnsafeCatalogKeyError";
    this.key = key;
    this.message = tooDeep
      ? `[typedintl] Catalog nests deeper than ${MAX_CATALOG_DEPTH} levels at key ${JSON.stringify(key)} (${loc.label}:${loc.line}:${loc.column}): the runtime drops objects nested that deep, so catalogs may not use them. Flatten the catalog.`
      : `[typedintl] Unsafe catalog key ${JSON.stringify(key)} at ${loc.label}:${loc.line}:${loc.column}: keys named __proto__, constructor or prototype can reach the object prototype, so catalogs may not use them. Rename the key.`;
  }
}

/** Throws for the first unsafe key, if any. */
function refuseUnsafeKeys(
  keys: readonly UnsafeCatalogKey[],
  where: { readonly file: string; readonly label: string },
): void {
  const [first] = keys;
  if (first === undefined) return;
  throw new UnsafeCatalogKeyError(
    where.file,
    { ...first, label: where.label },
    first.key,
    first.tooDeep === true,
  );
}

/** Where catalogs are looked for: shared by {@link isCatalogModule} and the transforms. */
export interface CatalogScopeOptions {
  /** Loaded `typedintl.config.ts` (`loadCliConfig`). */
  readonly config: CliConfig;
  /** Project root the `catalogs` globs are relative to. @default process.cwd() */
  readonly root?: string | undefined;
  /**
   * Catalogs outside `root` (globs starting with `../`) are precompiled while they stay inside
   * this directory, the workspace root. @default root
   */
  readonly workspaceRoot?: string | undefined;
  /**
   * `true` appends the `registerCompiled(...)` call (ICU configs); `false` only parses the
   * messages (errors are still thrown), for setups that keep the parser. Keys are checked and
   * verified catalogs marked either way.
   *
   * @default true
   */
  readonly register?: boolean | undefined;
  /** Compiles templates to IR. @default the typedintl copy the CLI resolves */
  readonly compiler?: IcuCompiler | undefined;
}

/** Options for {@link transformCatalogModule}. */
export interface TransformCatalogOptions extends CatalogScopeOptions {
  /** Module source (TypeScript or JavaScript). */
  readonly code: string;
  /** Module id: an absolute file path, optionally with a `?query`. */
  readonly id: string;
  /**
   * Specifier of the real ICU parser module, imported by modules that cannot be resolved
   * statically. Must not be aliased. @default the resolved path of `@typedintl/core/syntax/icu`
   */
  readonly parserImport?: string | undefined;
  /** Receives non-fatal problems (a catalog that keeps the parser). */
  readonly onWarning?: ((message: string) => void) | undefined;
}

/** Options for {@link transformJsonCatalog}. */
export interface TransformJsonCatalogOptions extends CatalogScopeOptions {
  /** The catalog's JSON text. */
  readonly json: string;
  /** Module id: an absolute `.json` path, optionally with a `?query`. */
  readonly id: string;
  /**
   * The JavaScript module a bundler already made of the JSON (Vite's `vite:json` output): the
   * registration is appended to it. When omitted, the result is a new ES module with the JSON as
   * its default export and a named export per identifier-safe top-level key (as webpack does).
   */
  readonly module?: string | undefined;
}

/** Output of {@link transformCatalogModule} and {@link transformJsonCatalog}. */
export interface TransformCatalogResult {
  /** Module source with the registration appended. */
  readonly code: string;
  /** Source map from the input to `code`. */
  readonly map: SourceMap;
}

type CacheEntry = { readonly ir: unknown } | Error;
const irCaches = new WeakMap<IcuCompiler["parse"], Map<string, CacheEntry>>();

function parseCached(compiler: IcuCompiler, template: string): CacheEntry {
  let cache = irCaches.get(compiler.parse);
  if (cache === undefined) {
    cache = new Map();
    irCaches.set(compiler.parse, cache);
  }
  let entry = cache.get(template);
  if (entry === undefined) {
    try {
      entry = { ir: compiler.parse(template) };
    } catch (error) {
      entry = error instanceof Error ? error : new Error(String(error));
    }
    // A Map iterates in insertion order: its first key is the least recently used.
    if (cache.size >= MAX_CACHED) {
      const [oldest] = cache.keys();
      if (oldest !== undefined) cache.delete(oldest);
    }
  } else {
    cache.delete(template);
  }
  cache.set(template, entry);
  return entry;
}

const toPosix = (file: string): string => file.replaceAll("\\", "/");

const isFile = (file: string): boolean => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * Where a module id's query or hash starts. A `?` or `#` can also be part of a directory or file
 * name, so the suffix starts at the first one that ends an existing file; for ids that are not on
 * disk, at the first one (Vite's `cleanUrl`).
 */
function suffixStart(id: string): number {
  const first = id.search(SUFFIX_RE);
  if (first === -1 || isFile(id)) return id.length;
  for (let at = first; at < id.length; at += 1) {
    if ((id[at] === "?" || id[at] === "#") && isFile(id.slice(0, at))) return at;
  }
  return first;
}

const stripVirtualPrefix = (id: string): string => (id.startsWith("\0") ? id.slice(1) : id);

/** Strip a bundler query or hash and the virtual-module prefix from a module id. */
export function cleanModuleId(id: string): string {
  const bare = stripVirtualPrefix(id);
  return bare.slice(0, suffixStart(bare));
}

/**
 * The file a module id names, when it is the plain module: no query, or only Vite's `?v=`/`?t=`
 * cache busters (and `?import`). `?raw`, `?url`, `?inline`, `?worker` and other queries load
 * something else.
 */
function plainModulePath(id: string): string | undefined {
  const bare = stripVirtualPrefix(id);
  const at = suffixStart(bare);
  const suffix = bare.slice(at);
  return suffix.length === 0 || CACHE_BUSTER_RE.test(suffix) ? bare.slice(0, at) : undefined;
}

/** Every glob of `config.catalogs` (pattern list or per-locale map). */
export function catalogGlobs(config: CliConfig): string[] {
  return Array.isArray(config.catalogs)
    ? config.catalogs
    : Object.values(config.catalogs).flatMap((value) => (Array.isArray(value) ? value : [value]));
}

interface CatalogMatcher {
  readonly include: readonly RegExp[];
  readonly exclude: readonly RegExp[];
}

const matchers = new WeakMap<CliConfig, CatalogMatcher>();

function matcherFor(config: CliConfig): CatalogMatcher {
  let matcher = matchers.get(config);
  if (matcher === undefined) {
    matcher = {
      include: compileGlobs(catalogGlobs(config)),
      exclude: compileGlobs(config.exclude),
    };
    matchers.set(config, matcher);
  }
  return matcher;
}

const isInside = (dir: string, file: string): boolean => {
  const rel = path.relative(dir, file);
  return !(rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel));
};

/**
 * Path of `file` relative to `root` (POSIX), or `undefined` when it is outside `workspaceRoot`
 * (a file above `root` but inside the workspace keeps its `../` prefix, as the globs write it).
 */
function relativeTo(root: string, file: string, workspaceRoot = root): string | undefined {
  const rel = toPosix(path.relative(root, file));
  if (rel.length === 0 || path.isAbsolute(rel)) return undefined;
  if (rel.startsWith("../") && !isInside(workspaceRoot, file)) return undefined;
  return rel;
}

type CatalogKind = "catalog" | "barrel";

/** A barrel (`index.ts`) matching the `catalogs` globs is excluded from them but still precompiled. */
function catalogKind(file: string, scope: CatalogScopeOptions): CatalogKind | undefined {
  const root = scope.root ?? process.cwd();
  const workspaceRoot = scope.workspaceRoot ?? root;
  // A root or id under a symlink (macOS's /var is /private/var) is compared by real path too.
  const rel =
    relativeTo(root, file, workspaceRoot) ??
    relativeTo(realDirOf(root), realPathOf(file), realDirOf(workspaceRoot));
  if (rel === undefined || NODE_MODULES_SEGMENT_RE.test(rel) || COMMONJS_EXT_RE.test(rel)) {
    return undefined;
  }
  const { include, exclude } = matcherFor(scope.config);
  if (!matchesAnyGlob(rel, include)) return undefined;
  if (!matchesAnyGlob(rel, exclude)) return "catalog";
  return BARREL_RE.test(rel) ? "barrel" : undefined;
}

/**
 * Whether `id` is a catalog module of `config`: its path relative to `root` matches a `catalogs`
 * glob and no `exclude` glob, it is not in `node_modules`, and it is inside `workspaceRoot`.
 *
 * @param id - Module id (absolute path, optionally with a query).
 * @param config - Loaded config.
 * @param root - Project root. @default process.cwd()
 * @param workspaceRoot - Boundary for catalogs above `root` (`../` globs). @default root
 * @returns `true` for catalog modules.
 */
export function isCatalogModule(
  id: string,
  config: CliConfig,
  root = process.cwd(),
  workspaceRoot = root,
): boolean {
  const file = plainModulePath(id);
  return file !== undefined && catalogKind(file, { config, root, workspaceRoot }) === "catalog";
}

/**
 * Whether the plugins transform `id`: a catalog module ({@link isCatalogModule}), or an `index`
 * barrel matching the `catalogs` globs (excluded from them, but it may hold messages too).
 *
 * @param id - Module id (absolute path, optionally with a query).
 * @param scope - Config, root and workspace root.
 * @returns `true` when the transform handles `id`.
 */
export function isPrecompileTarget(id: string, scope: CatalogScopeOptions): boolean {
  const file = plainModulePath(id);
  return file !== undefined && catalogKind(file, scope) !== undefined;
}

/** Resolve a relative import of `file` to an existing module path, without a bundler. */
function resolveRelative(file: string, specifier: string): string | undefined {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return undefined;
  const base = path.resolve(path.dirname(file), specifier);
  const candidates = [
    base,
    ...(JS_EXT_RE.test(base)
      ? [base.replace(JS_EXT_RE, ".$1ts"), base.replace(JS_EXT_RE, ".tsx")]
      : []),
    ...MODULE_EXTENSIONS.map((ext) => `${base}${ext}`),
    ...MODULE_EXTENSIONS.map((ext) => path.join(base, `index${ext}`)),
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

interface StaticProblem {
  readonly reason: string;
  readonly line: number;
  readonly column: number;
}

/**
 * What stops the module's exports from being covered by build-time IR. Identifiers imported from
 * (and modules re-exported from) other catalog modules are fine: those register their own IR.
 */
function staticProblems(
  file: string,
  extraction: ModuleCatalogExtraction,
  isCatalog: (resolved: string) => boolean,
): StaticProblem[] {
  const fromCatalog = (specifier: string): boolean => {
    const resolved = resolveRelative(file, specifier);
    return resolved !== undefined && isCatalog(resolved);
  };
  const problems: StaticProblem[] = [];
  for (const value of extraction.unresolved) {
    const source =
      value.identifier === undefined ? undefined : extraction.imports.get(value.identifier);
    if (source === undefined || !fromCatalog(source)) problems.push(value);
  }
  for (const reexport of extraction.reexports) {
    if (!fromCatalog(reexport.source)) {
      problems.push({ ...reexport, reason: `re-export from "${reexport.source}"` });
    }
  }
  return problems;
}

/**
 * The IR map as a JavaScript expression (stable: templates sorted). The only place that encodes
 * IR into the bundle.
 */
function serializeMessages(messages: ReadonlyMap<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const template of [...messages.keys()].toSorted()) sorted[template] = messages.get(template);
  return JSON.stringify(sorted);
}

const REGISTER_IMPORT = `import { registerCompiled as __typedintl_registerCompiled } from "${RUNTIME_SPECIFIER}";\n`;

/** Marks `bindings` (verified catalogs) as trusted: the runtime stores them without the key scan. */
const trustCode = (bindings: readonly string[]): string =>
  `\n;import { trustedCatalog as __typedintl_trustedCatalog } from "${TRUST_SPECIFIER}";\n${bindings
    .map((binding) => `__typedintl_trustedCatalog(${binding});\n`)
    .join("")}`;

/** The code appended to a catalog, and whether a ref reads the rewritten default export. */
interface Registration {
  readonly code: string;
  readonly readsDefault: boolean;
}

/** The code appended to a catalog whose strings all compiled at build time. */
function registration(
  messages: ReadonlyMap<string, unknown>,
  compiler: IcuCompiler,
  candidates: ReadonlyMap<string, RefCandidate> = new Map(),
): Registration {
  const templates = [...messages.keys()].toSorted();
  let readsDefault = false;
  let payload: RegistryPayload;
  if (compiler.packEntries !== undefined) {
    const refs = chooseRefs(templates, candidates);
    const entries = templates.map((template, idx): PackInput => {
      const ref = refs[idx];
      if (ref !== undefined && refRoot(ref) === DEFAULT_BINDING) readsDefault = true;
      return { template, ref, ir: messages.get(template) };
    });
    payload = compiler.packEntries(entries);
  } else if (compiler.pack === undefined) {
    payload = { source: serializeMessages(messages), version: compiler.version };
  } else {
    payload = compiler.pack(templates);
  }
  const code = `\n;${REGISTER_IMPORT}__typedintl_registerCompiled(${payload.source}, ${payload.version});\n`;
  return { code, readsDefault };
}

/** `export default <expression>` to `const __typedintl_default = <expression>`, re-exported. */
function bindDefault(
  output: MagicString,
  code: string,
  defaultExport: NonNullable<ModuleCatalogExtraction["defaultExport"]>,
): void {
  const { start, expressionStart, end, wrapped } = defaultExport;
  output.overwrite(start, expressionStart, `const ${DEFAULT_BINDING} = `);
  if (wrapped !== undefined) {
    // The handle wraps the bound messages: refs and trust marks read the object itself.
    output.overwrite(
      wrapped.valueEnd,
      end,
      `;\nexport default ${wrapped.callee}(${DEFAULT_BINDING});`,
    );
    return;
  }
  const terminator = code.slice(start, end).trimEnd().endsWith(";") ? "" : ";";
  output.appendLeft(end, `${terminator}\nexport { ${DEFAULT_BINDING} as default };`);
}

const parserPaths = new Map<string, string>();

function defaultParserImport(root: string): string {
  let resolved = parserPaths.get(root);
  if (resolved === undefined) {
    try {
      resolved = toPosix(createRequire(path.join(root, "package.json")).resolve(ICU_SPECIFIER));
    } catch (error) {
      throw new Error(
        `[typedintl] Cannot resolve "${ICU_SPECIFIER}" from ${root}: a catalog that cannot be precompiled statically imports the ICU parser, so the app must depend on typedintl. Install it there, or set the plugin's \`root\` to the app directory.`,
        { cause: error },
      );
    }
    parserPaths.set(root, resolved);
  }
  return resolved;
}

/**
 * Runtime fallback: parse the strings of the given values that the build did not already compile
 * (`seed`), once, when the module loads.
 */
const RUNTIME_COLLECT = `function __typedintl_compileValues(values, seed) {
  const out = Object.assign(Object.create(null), seed);
  const seen = new Set();
  const visit = (value) => {
    if (typeof value === "string") {
      if (/${NEEDS_PARSE_RE.source}/u.test(value) && !(value in out)) {
        try { out[value] = __typedintl_parseICU(value).ir; } catch {}
      }
    } else if (value !== null && typeof value === "object" && !seen.has(value)) {
      seen.add(value);
      for (const key in value) visit(value[key]);
    }
  };
  visit(values);
  return out;
}`;

interface FallbackInput {
  readonly extraction: ModuleCatalogExtraction;
  readonly parserImport: string;
  readonly messages: ReadonlyMap<string, unknown>;
  readonly version: number;
}

function appendFallback(output: MagicString, input: FallbackInput): void {
  const { extraction } = input;
  const values = [...extraction.exportedLocals];
  const { defaultExport } = extraction;
  if (defaultExport !== undefined) {
    output.overwrite(
      defaultExport.start,
      defaultExport.expressionStart,
      "const __typedintl_default = ",
    );
    values.push("__typedintl_default");
  }
  const reexports = extraction.reexports.map(
    (reexport, i) =>
      `import * as __typedintl_reexport${i} from ${JSON.stringify(reexport.source)};\n`,
  );
  values.push(...extraction.reexports.map((_, i) => `__typedintl_reexport${i}`));
  output.append(
    `\n;import { parseICU as __typedintl_parseICU } from ${JSON.stringify(input.parserImport)};\n` +
      REGISTER_IMPORT +
      reexports.join("") +
      `${RUNTIME_COLLECT}\n` +
      `__typedintl_registerCompiled(__typedintl_compileValues([${values.join(", ")}], ${serializeMessages(input.messages)}), ${input.version});\n` +
      (defaultExport === undefined ? "" : "export { __typedintl_default as default };\n"),
  );
}

/** Parse every string that needs it, once; an invalid template throws with its location. */
function compileStrings(
  strings: readonly CatalogString[],
  compiler: IcuCompiler,
  where: { readonly file: string; readonly label: string },
): Map<string, unknown> {
  const messages = new Map<string, unknown>();
  for (const leaf of strings) {
    if (!needsParse(leaf.value) || messages.has(leaf.value)) continue;
    const entry = parseCached(compiler, leaf.value);
    if (entry instanceof Error) {
      throw new CatalogTransformError(
        where.file,
        { line: leaf.line, column: leaf.column, label: where.label },
        leaf.value,
        entry.message.replace(LIBRARY_PREFIX_RE, ""),
      );
    }
    messages.set(leaf.value, entry.ir);
  }
  return messages;
}

const toResult = (output: MagicString, file: string): TransformCatalogResult => ({
  code: output.toString(),
  map: output.generateMap({ hires: "boundary", source: file, includeContent: true }),
});

/** A copy of a cached result, so a bundler that edits the map cannot change the cache. */
function copyResult({ code, map }: TransformCatalogResult): TransformCatalogResult {
  const props: Omit<DecodedSourceMap, "mappings"> & { mappings: string } = {
    sources: [...map.sources],
    names: [...map.names],
    mappings: map.mappings,
  };
  if (map.file !== undefined) props.file = map.file;
  if (map.sourcesContent !== undefined) props.sourcesContent = [...map.sourcesContent];
  return { code, map: new SourceMap(props) };
}

/** What a module's content alone determines: its strings, their IR, and the static result. */
interface ModuleAnalysis {
  readonly content: string;
  /** The ICU messages were compiled (an ICU config); otherwise `messages` is empty. */
  readonly icu: boolean;
  /** `undefined` when the module does not parse. */
  readonly extraction: ModuleCatalogExtraction | undefined;
  /** The syntax error, when the module does not parse. */
  readonly parseError?: string | undefined;
  readonly messages: ReadonlyMap<string, unknown>;
  /**
   * Bindings of the exported objects (the default export as `__typedintl_default`) that are static
   * literals with verified keys: the module marks them trusted.
   */
  readonly trusted: readonly string[];
  /** The result when the module is fully static, once computed, with and without registration. */
  result?: TransformCatalogResult | undefined;
  unregistered?: TransformCatalogResult | undefined;
}

/** A JSON catalog's strings, IR and result, for one JSON text and bundler module. */
interface JsonAnalysis {
  readonly json: string;
  readonly module: string | undefined;
  /** The ICU messages were compiled (an ICU config). */
  readonly icu: boolean;
  readonly strings: readonly CatalogString[];
  /** `undefined` when the JSON does not parse. */
  readonly messages: ReadonlyMap<string, unknown> | undefined;
  /** The module's default export is provably the JSON's value (keys verified): marked trusted. */
  readonly trusted: boolean;
  result?: TransformCatalogResult | undefined;
  unregistered?: TransformCatalogResult | undefined;
}

const moduleCaches = new WeakMap<IcuCompiler, Map<string, ModuleAnalysis>>();
const jsonCaches = new WeakMap<IcuCompiler, Map<string, JsonAnalysis>>();

function cacheFor<TEntry>(
  caches: WeakMap<IcuCompiler, Map<string, TEntry>>,
  compiler: IcuCompiler,
): Map<string, TEntry> {
  let cache = caches.get(compiler);
  if (cache === undefined) {
    cache = new Map();
    caches.set(compiler, cache);
  }
  return cache;
}

/** The cached entry for `key` when `matches` it, else `compute()` (cached, least recently used out). */
function memoized<TEntry>(
  cache: Map<string, TEntry>,
  key: string,
  matches: (entry: TEntry) => boolean,
  compute: () => TEntry,
): TEntry {
  const hit = cache.get(key);
  cache.delete(key);
  const entry = hit !== undefined && matches(hit) ? hit : compute();
  if (cache.size >= MAX_CACHED_MODULES) {
    const oldest = cache.keys().next();
    if (oldest.done !== true) cache.delete(oldest.value);
  }
  cache.set(key, entry);
  return entry;
}

function labelOf(scope: CatalogScopeOptions, file: string): string {
  const root = scope.root ?? process.cwd();
  return relativeTo(root, file, scope.workspaceRoot ?? root) ?? file;
}

/** Warn that a module which does not parse is not precompiled (the bundler reports the error). */
function unparsed(
  options: TransformCatalogOptions,
  label: string,
  error: string | undefined,
): null {
  options.onWarning?.(
    `[typedintl] ${label} does not parse (${error ?? "syntax error"}), so its messages are not precompiled and t() reports them as "ICU template is not precompiled".`,
  );
  return null;
}

/**
 * Precompile the ICU messages of one catalog module: statically extract its strings (nothing is
 * executed), parse each template once, and append
 * `registerCompiled({ template: IR, ... }, ICU_COMPILED_VERSION)` so the parser-free
 * `@typedintl/core/syntax/icu/precompiled` adapter can format them. Exports and types are untouched.
 * `index` barrels matching the `catalogs` globs are handled too.
 *
 * A module whose exports cannot be resolved statically (computed values, imports from non-catalog
 * modules, `let` bindings, top-level statements that may change exports) also imports
 * `parserImport` and, when it loads, parses the strings the build could not see. That is reported
 * through `onWarning`.
 *
 * Whatever the syntax, and with `register: false`: keys named `__proto__`, `constructor` or
 * `prototype` (in any form: identifier, string, computed literal, method or accessor) throw, and
 * when the module is fully static (`staticExports`: only literal `const`s and exports, every
 * initializer evaluated), its default export and exported `const` objects are marked with
 * `trustedCatalog` (from `@typedintl/core/trust`), so the runtime stores them without its key scan.
 *
 * @param options - Source, id, config, root and hooks.
 * @returns The transformed code and source map, or `null` when `id` is not a catalog module (or
 * has a query such as `?raw`), nothing needs parsing (or `register` is `false`, or the config is
 * not ICU) and nothing can be marked trusted, or the module does not parse (reported through
 * `onWarning` when precompiling; the bundler reports the syntax error itself).
 * @throws CatalogTransformError for a message that is not valid ICU, and its subclass
 * UnsafeCatalogKeyError for an unsafe key.
 * @example
 * ```ts
 * const out = transformCatalogModule({ code, id: "/app/src/i18n/locales/de/common.ts", config, root: "/app" });
 * ```
 */
export function transformCatalogModule(
  options: TransformCatalogOptions,
): TransformCatalogResult | null {
  const { code, config } = options;
  const file = plainModulePath(options.id);
  if (file === undefined || file.endsWith(".json") || catalogKind(file, options) === undefined) {
    return null;
  }
  const icu = config.syntax === "icu";
  const label = labelOf(options, file);
  const compiler = options.compiler ?? bundledCompiler;
  const analysis = memoized(
    cacheFor(moduleCaches, compiler),
    file,
    (entry) => entry.content === code && entry.icu === icu,
    () => analyzeModule(file, code, icu ? compiler : undefined, label),
  );
  const { extraction, messages } = analysis;
  const register = icu && options.register !== false;
  if (extraction === undefined)
    return register ? unparsed(options, label, analysis.parseError) : null;

  const problems = register
    ? staticProblems(file, extraction, (resolved) => catalogKind(resolved, options) !== undefined)
    : [];
  const output = new MagicString(code);
  if (problems.length > 0) {
    return fallbackResult(output, {
      options,
      problems,
      extraction,
      messages,
      file,
      label,
      compiler,
    });
  }
  const registers = register && messages.size > 0;
  if (!registers && analysis.trusted.length === 0) return null;
  return cachedOutput(analysis, registers, (withIr) =>
    staticResult(output, analysis, withIr ? compiler : undefined, file),
  );
}

/**
 * The analysis's output, built once per analysis: registered, or with only its trust marks.
 */
function cachedOutput(
  analysis: {
    result?: TransformCatalogResult | undefined;
    unregistered?: TransformCatalogResult | undefined;
  },
  registers: boolean,
  build: (registers: boolean) => TransformCatalogResult | undefined,
): TransformCatalogResult | null {
  const result = registers
    ? (analysis.result ??= build(true))
    : (analysis.unregistered ??= build(false));
  return result === undefined ? null : copyResult(result);
}

/** A module the build cannot read statically: it keeps the parser for what the build missed. */
function fallbackResult(
  output: MagicString,
  input: {
    readonly options: TransformCatalogOptions;
    readonly problems: readonly StaticProblem[];
    readonly extraction: ModuleCatalogExtraction;
    readonly messages: ReadonlyMap<string, unknown>;
    readonly file: string;
    readonly label: string;
    readonly compiler: IcuCompiler;
  },
): TransformCatalogResult {
  const { options, problems, extraction, messages, file, label, compiler } = input;
  const shown = problems
    .slice(0, 3)
    .map((problem) => `${problem.reason} (${label}:${problem.line}:${problem.column})`)
    .join("; ");
  options.onWarning?.(
    `[typedintl] ${label} cannot be precompiled statically: ${shown}. This catalog module keeps the ICU parser and parses the messages the build could not see when it loads (correct, but larger). Use string literals, top-level constants, composeCatalogs/errorMessages, or imports from other catalog modules; otherwise messages missing from the registry make t() report "ICU template is not precompiled".`,
  );
  const parserImport = options.parserImport ?? defaultParserImport(options.root ?? process.cwd());
  appendFallback(output, { extraction, parserImport, messages, version: compiler.version });
  return toResult(output, file);
}

/**
 * Extract a module's strings and check its keys, and compile its templates when `compiler` is
 * given (ICU configs); an invalid template throws with its location.
 */
function analyzeModule(
  file: string,
  code: string,
  compiler: IcuCompiler | undefined,
  label: string,
): ModuleAnalysis {
  const icu = compiler !== undefined;
  let extraction: ModuleCatalogExtraction;
  try {
    extraction = extractModuleCatalog(file, code, { refs: compiler?.packEntries !== undefined });
  } catch (error) {
    // Only a syntax error is the bundler's to report; anything else fails the build loudly.
    if (!(error instanceof SyntaxError)) throw error;
    return {
      content: code,
      icu,
      extraction: undefined,
      parseError: error.message,
      messages: new Map(),
      trusted: [],
    };
  }
  refuseUnsafeKeys(extraction.unsafeKeys, { file, label });
  const messages = icu ? compileStrings(extraction.strings, compiler, { file, label }) : new Map();
  return { content: code, icu, extraction, messages, trusted: trustable(file, code, extraction) };
}

/** The bindings to mark trusted ({@link trustedExports}), for a module without imports' values. */
function trustable(file: string, code: string, extraction: ModuleCatalogExtraction): string[] {
  if (extraction.unresolved.length > 0 || extraction.reexports.length > 0) return [];
  return trustedExports(file, code, {
    defaultBinding: extraction.defaultExport === undefined ? undefined : DEFAULT_BINDING,
    names: extraction.exportedLocals,
  });
}

/**
 * A fully static module with its trust marks and, given `compiler`, its registration appended
 * (refs read its own bindings).
 */
function staticResult(
  output: MagicString,
  analysis: ModuleAnalysis,
  compiler: IcuCompiler | undefined,
  file: string,
): TransformCatalogResult {
  const { extraction, messages, content, trusted } = analysis;
  const defaultExport = extraction?.defaultExport;
  const refs = extraction === undefined ? undefined : refCandidates(extraction.strings, content);
  const registered =
    compiler !== undefined && messages.size > 0
      ? registration(messages, compiler, refs)
      : undefined;
  const marksDefault = trusted.includes(DEFAULT_BINDING);
  if ((marksDefault || registered?.readsDefault === true) && defaultExport !== undefined) {
    bindDefault(output, content, defaultExport);
  }
  if (trusted.length > 0) output.append(trustCode(trusted));
  if (registered !== undefined) output.append(registered.code);
  return toResult(output, file);
}

/**
 * `const __typedintl_json = JSON.parse("…");` with a default export and identifier-safe named
 * exports. The module holds the parsed value re-serialized as a string literal, never the file's
 * text: a file that is not JSON throws instead of becoming JavaScript that runs at build time.
 */
function jsonModule(json: string, file: string): MagicString {
  let parsed: unknown;
  try {
    // A leading BOM is whitespace to a JavaScript parser, not to `JSON.parse`.
    parsed = JSON.parse(json.startsWith("\uFEFF") ? json.slice(1) : json);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SyntaxError(`[typedintl] ${toPosix(file)} is not valid JSON: ${reason}`, {
      cause: error,
    });
  }
  const output = new MagicString(json);
  const data = `JSON.parse(${JSON.stringify(JSON.stringify(parsed))})`;
  if (json.length > 0) output.overwrite(0, json.length, data);
  output.prepend(`const ${JSON_BINDING} = `);
  output.append(`;\nexport default ${JSON_BINDING};\n`);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return output;
  for (const key of Object.keys(parsed)) {
    if (isExportName(key)) {
      output.append(`export const ${key} = ${JSON_BINDING}[${JSON.stringify(key)}];\n`);
    }
  }
  return output;
}

/**
 * A JSON file as an ES module: the JSON as the default export, plus a named export per
 * identifier-safe top-level key (what webpack offers for JSON). For loaders that must emit
 * JavaScript for a JSON file that turned out not to be a catalog.
 *
 * @param json - JSON text.
 * @param file - File path (for the source map and the error).
 * @returns The module and source map.
 * @throws SyntaxError naming `file` when `json` is not valid JSON.
 */
export function jsonToModule(json: string, file: string): TransformCatalogResult {
  return toResult(jsonModule(json, file), file);
}

/**
 * Precompile the ICU messages of a JSON catalog: parse each template of `json` once and append
 * `registerCompiled({...IR})` to `module` (the bundler's JavaScript for the JSON), or emit a new
 * ES module holding the JSON plus the registration. Whatever the syntax, and with
 * `register: false`: keys named `__proto__`, `constructor` or `prototype`, at any depth, throw;
 * otherwise the default export is marked with `trustedCatalog` (for `module`, when its default
 * export is provably the JSON's value), so the runtime stores it without its key scan.
 *
 * @param options - JSON text, the bundler's module (optional), id, config and root.
 * @returns The JavaScript module and source map, or `null` when `id` is not a JSON catalog module,
 * the JSON does not parse (the bundler reports it), or (with `module`) nothing is registered and
 * nothing can be marked trusted.
 * @throws CatalogTransformError for a message that is not valid ICU, and its subclass
 * UnsafeCatalogKeyError for an unsafe key.
 */
export function transformJsonCatalog(
  options: TransformJsonCatalogOptions,
): TransformCatalogResult | null {
  const file = plainModulePath(options.id);
  if (file === undefined || !file.endsWith(".json") || catalogKind(file, options) !== "catalog") {
    return null;
  }
  const icu = options.config.syntax === "icu";
  const compiler = options.compiler ?? bundledCompiler;
  const { json, module } = options;
  const label = labelOf(options, file);
  const analysis = memoized(
    cacheFor(jsonCaches, compiler),
    file,
    (entry) => entry.json === json && entry.module === module && entry.icu === icu,
    () => analyzeJson(json, module, icu ? compiler : undefined, { file, label }),
  );
  const { messages } = analysis;
  if (messages === undefined) return null;
  const registers = icu && options.register !== false && messages.size > 0;
  if (module !== undefined && !registers && !analysis.trusted) return null;
  return cachedOutput(analysis, registers, (withIr) =>
    jsonResult(analysis, withIr ? compiler : undefined, file),
  );
}

function analyzeJson(
  json: string,
  module: string | undefined,
  compiler: IcuCompiler | undefined,
  where: { readonly file: string; readonly label: string },
): JsonAnalysis {
  const icu = compiler !== undefined;
  let strings: CatalogString[];
  const unsafeKeys: UnsafeCatalogKey[] = [];
  try {
    strings = extractJsonCatalog(json, module === undefined ? JSON_BINDING : undefined, unsafeKeys);
  } catch {
    return { json, module, icu, strings: [], messages: undefined, trusted: false };
  }
  refuseUnsafeKeys(unsafeKeys, where);
  const messages = icu ? compileStrings(strings, compiler, where) : new Map<string, unknown>();
  // A module this transform writes holds the JSON's value; a bundler's must provably export it.
  const trusted = module === undefined || defaultExportIsJson(where.file, module, json);
  return { json, module, icu, strings, messages, trusted };
}

/** Refs into the bundler's module for a JSON file, by template (none when it is not static). */
function bundlerModuleRefs(file: string, module: string): ModuleCatalogExtraction | undefined {
  try {
    return extractModuleCatalog(`${file}.js`, module, { refs: true });
  } catch {
    return undefined;
  }
}

/**
 * Templates with no ref in the bundler's module (Vite's `JSON.parse("…")` form for JSON over
 * 10 kB holds them in no string literal) get refs into the default export by the JSON's own paths,
 * when that export is provably the JSON's value. Without them the registration repeats every
 * template.
 */
function addDefaultPathRefs(
  refs: Map<string, RefCandidate>,
  input: {
    readonly messages: ReadonlyMap<string, unknown>;
    readonly json: string;
    readonly module: string;
    readonly file: string;
  },
): void {
  const { messages, json, module, file } = input;
  if ([...messages.keys()].every((template) => refs.has(template))) return;
  if (!defaultExportIsJson(file, module, json)) return;
  let strings: CatalogString[];
  try {
    strings = extractJsonCatalog(json, DEFAULT_BINDING);
  } catch {
    return;
  }
  for (const [template, candidate] of refCandidates(strings, json)) {
    if (!refs.has(template)) refs.set(template, candidate);
  }
}

/** The JSON catalog's module, marked trusted, with the registration appended given `compiler`. */
function jsonResult(
  analysis: JsonAnalysis,
  compiler: IcuCompiler | undefined,
  file: string,
): TransformCatalogResult {
  const { json, module, trusted } = analysis;
  const messages =
    compiler === undefined
      ? new Map<string, unknown>()
      : (analysis.messages ?? new Map<string, unknown>());
  if (module !== undefined) {
    return bundlerJsonResult({ json, module, messages, trusted }, compiler, file);
  }
  const output = jsonModule(json, file);
  output.append(trustCode([JSON_BINDING]));
  if (compiler !== undefined && messages.size > 0) {
    output.append(registration(messages, compiler, refCandidates(analysis.strings, json)).code);
  }
  return toResult(output, file);
}

/** {@link jsonResult} for the bundler's JavaScript of a JSON catalog. */
/** The registration for a bundler's JSON module, with refs into it where it can. */
function bundlerRegistration(
  input: {
    readonly json: string;
    readonly module: string;
    readonly messages: ReadonlyMap<string, unknown>;
    readonly extraction: ModuleCatalogExtraction | undefined;
    readonly file: string;
  },
  compiler: IcuCompiler,
): Registration {
  const { json, module, messages, extraction, file } = input;
  const refs = refCandidates(extraction?.strings ?? [], module);
  if (extraction?.defaultExport !== undefined) {
    addDefaultPathRefs(refs, { messages, json, module, file });
  }
  return registration(messages, compiler, refs);
}

function bundlerJsonResult(
  input: {
    readonly json: string;
    readonly module: string;
    readonly messages: ReadonlyMap<string, unknown>;
    /** The default export is provably the JSON's value. */
    readonly trusted: boolean;
  },
  compiler: IcuCompiler | undefined,
  file: string,
): TransformCatalogResult {
  const { module, messages, trusted } = input;
  const output = new MagicString(module);
  if (messages.size === 0 && !trusted) return toResult(output, file);
  const extraction = bundlerModuleRefs(file, module);
  const defaultExport = extraction?.defaultExport;
  const registered =
    compiler === undefined || messages.size === 0
      ? undefined
      : bundlerRegistration({ ...input, extraction, file }, compiler);
  const trust = trusted && defaultExport !== undefined;
  if (defaultExport !== undefined && (trust || registered?.readsDefault === true)) {
    bindDefault(output, module, defaultExport);
  }
  if (trust) output.append(trustCode([DEFAULT_BINDING]));
  if (registered !== undefined) output.append(registered.code);
  return toResult(output, file);
}
