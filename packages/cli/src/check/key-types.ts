/**
 * Keys built from variables, resolved by their TypeScript types. The scanner leaves each key
 * argument that is not static as a {@link TypedKeyRequest}; here the project's own TypeScript says
 * which strings its expressions can be. A finite set gives one reference per key; what stays
 * unknown falls back to the key's static lead (a dynamic prefix), its pattern, or `dynamic-key`.
 *
 * TypeScript is loaded from the project, and only when a file has such a key: the compiler API of
 * TypeScript 5 and 6 (`createProgram`), or the native compiler's API of TypeScript 7
 * (`typescript/unstable/sync`).
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { joinPrefix } from "./scanner.js";
import type {
  DynamicKeyFinding,
  ExtractedKeyRef,
  FileScanResult,
  TypedKeyRequest,
} from "./scanner.js";

/** Stands for text a type does not bound (`string`, `number`), inside a key shape. */
const WILD = "\uE000";
/** Marks `undefined`, `null`, `true` and `false`: text in a template, no key on their own. */
const NON_KEY = "\uE001";
/** Most keys one argument may resolve to; a larger type is every key, which says nothing. */
const MAX_KEYS = 1000;
const MAX_DEPTH = 8;

type Range = readonly [start: number, end: number];

/** An expression whose type is read: `whole` when it is the entire key argument (or a branch). */
interface TypeQuery {
  readonly range: Range;
  readonly whole: boolean;
}

/** Reads the strings expressions can be: per query, key shapes, or `undefined` when unbounded. */
interface KeyTypeReader {
  shapes(
    files: ReadonlyMap<string, readonly TypeQuery[]>,
  ): Map<string, (readonly string[] | undefined)[]>;
}

/** How a compiler API describes a type, as far as keys need. */
interface TypeAdapter<TType> {
  /** Members of a union. */
  members(type: TType): readonly TType[] | undefined;
  /** The text of a string or number literal type. */
  literal(type: TType): string | undefined;
  /** `"undefined"`, `"null"`, `"true"` or `"false"` for those types. */
  nonKey(type: TType): string | undefined;
  /** `string`, `number`, `bigint` and string mappings: text with no bound. */
  wide(type: TType): boolean;
  /** The texts and types of a template literal type. */
  template(type: TType): { texts: readonly string[]; types: readonly TType[] } | undefined;
  /** The constraint of a type parameter, indexed access or other deferred type. */
  constraint(type: TType): TType | undefined;
  /** `any` and `unknown`: a parameter of one says nothing about keys. */
  open(type: TType): boolean;
}

/**
 * Whether an argument of `type` can be every key its parameter (`declared`) takes: a helper that
 * passes its own `key: MessageKey` on reads no key in particular, so it stays a dynamic key.
 */
function coversParameter<TType>(
  adapter: TypeAdapter<TType>,
  declared: TType,
  type: TType,
  assignable: (source: TType, target: TType) => boolean,
): boolean {
  const bound = adapter.constraint(declared) ?? declared;
  if (adapter.wide(bound) || adapter.open(bound)) return false;
  // `<K extends MessageKey>(key: K) => t(key)`: what `K` can be is its constraint.
  return assignable(bound, adapter.constraint(type) ?? type);
}

/** Every string of `texts` and `holes` interleaved; `undefined` past {@link MAX_KEYS}. */
function product(
  texts: readonly string[],
  holes: readonly (readonly string[])[],
): string[] | undefined {
  let out = [texts[0] ?? ""];
  for (const [index, shapes] of holes.entries()) {
    if (out.length * shapes.length > MAX_KEYS) return undefined;
    const text = texts[index + 1] ?? "";
    out = out.flatMap((lead) => shapes.map((shape) => lead + shape + text));
  }
  return out;
}

/** The key shapes of `type`; `undefined` when it is no string type or too large a one. */
function shapesOf<TType>(
  adapter: TypeAdapter<TType>,
  type: TType,
  depth = 0,
): string[] | undefined {
  if (depth > MAX_DEPTH) return undefined;
  const members = adapter.members(type);
  if (members !== undefined) {
    const out: string[] = [];
    for (const member of members) {
      const shapes = shapesOf(adapter, member, depth + 1);
      if (shapes === undefined || out.length + shapes.length > MAX_KEYS) return undefined;
      out.push(...shapes);
    }
    return out;
  }
  const literal = adapter.literal(type);
  if (literal !== undefined) return [literal];
  const nonKey = adapter.nonKey(type);
  if (nonKey !== undefined) return [NON_KEY + nonKey];
  if (adapter.wide(type)) return [WILD];
  const template = adapter.template(type);
  if (template !== undefined) {
    const holes: string[][] = [];
    for (const inner of template.types) {
      const shapes = shapesOf(adapter, inner, depth + 1);
      if (shapes === undefined) return undefined;
      holes.push(shapes.map((shape) => shape.replaceAll(NON_KEY, "")));
    }
    return product(template.texts, holes);
  }
  const constraint = adapter.constraint(type);
  return constraint === undefined || constraint === type
    ? undefined
    : shapesOf(adapter, constraint, depth + 1);
}

/** The parts of a compiler's syntax tree read here; both APIs have them. */
interface AstNode {
  readonly pos: number;
  readonly end: number;
  readonly parent?: AstNode | undefined;
  getStart(sourceFile?: AstNode): number;
  forEachChild(visit: (node: AstNode) => void): void;
}

/** The node spanning each range exactly (the outermost one). */
function nodesAt(sourceFile: AstNode, ranges: readonly Range[]): (AstNode | undefined)[] {
  const found = Array.from<AstNode | undefined>({ length: ranges.length });
  const byEnd = new Map<number, number[]>();
  let first = Infinity;
  let last = 0;
  for (const [index, [start, end]] of ranges.entries()) {
    byEnd.set(end, [...(byEnd.get(end) ?? []), index]);
    first = Math.min(first, start);
    last = Math.max(last, end);
  }
  const visit = (node: AstNode): void => {
    if (node.end < first || node.pos > last) return;
    const indexes = byEnd.get(node.end);
    if (indexes !== undefined) {
      const start = node.getStart(sourceFile);
      for (const index of indexes) {
        if (found[index] === undefined && ranges[index]?.[0] === start) found[index] = node;
      }
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return found;
}

type Loose = Record<string, unknown>;
const field = (node: unknown, name: string): unknown =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- any object, read by field name
  typeof node === "object" && node !== null ? (node as Loose)[name] : undefined;

const WRAPPING_FIELDS = ["expression", "whenTrue", "whenFalse", "left", "right"];
const wraps = (parent: AstNode, child: AstNode): boolean =>
  WRAPPING_FIELDS.some((name) => field(parent, name) === child);

/**
 * The first argument of a call that `node` is, or is in through parentheses, casts, `?:`, `||`
 * and `??`; `undefined` when it is something else.
 */
function firstArgument(node: AstNode): AstNode | undefined {
  let top = node;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    const parent = top.parent;
    if (parent === undefined) return undefined;
    const args = field(parent, "arguments");
    if (Array.isArray(args)) return args[0] === top ? top : undefined;
    if (!wraps(parent, top)) return undefined;
    top = parent;
  }
  return undefined;
}

// ── TypeScript 5 and 6: the compiler API ────────────────────────────────────

interface ClassicType {
  readonly flags: number;
  readonly value?: unknown;
  readonly intrinsicName?: string;
  readonly types?: readonly ClassicType[];
  readonly texts?: readonly string[];
}

interface ClassicSignature {
  /** The signature this one instantiates: the generic one, before a call's inference. */
  readonly target?: ClassicSignature;
  getParameters(): readonly unknown[];
}

interface ClassicChecker {
  getTypeAtLocation(node: AstNode): ClassicType;
  getBaseConstraintOfType(type: ClassicType): ClassicType | undefined;
  getResolvedSignature(node: AstNode): ClassicSignature | undefined;
  getTypeOfSymbolAtLocation(symbol: unknown, node: AstNode): ClassicType;
  isTypeAssignableTo?(source: ClassicType, target: ClassicType): boolean;
}

interface ClassicConfig {
  readonly options: Loose;
  readonly fileNames: readonly string[];
  readonly projectReferences?: readonly { readonly path: string }[] | undefined;
}

interface ClassicTs {
  readonly sys: Loose;
  readonly TypeFlags: Record<string, number>;
  getParsedCommandLineOfConfigFile(
    file: string,
    options: Loose,
    host: Loose,
  ): ClassicConfig | undefined;
  resolveProjectReferencePath(reference: { readonly path: string }): string;
  createCompilerHost(options: Loose): ClassicHost;
  createProgram(options: {
    rootNames: readonly string[];
    options: Loose;
    host: ClassicHost;
    oldProgram: ClassicProgram | undefined;
    projectReferences: readonly { readonly path: string }[] | undefined;
  }): ClassicProgram;
}

interface ClassicProgram {
  getTypeChecker(): ClassicChecker;
  getSourceFile(file: string): AstNode | undefined;
}

interface ClassicHost {
  getSourceFile(file: string, languageVersionOrOptions: unknown, ...rest: unknown[]): unknown;
  readFile(file: string): string | undefined;
}

/**
 * What the programs of one run share: parsed files (the lib and `@types` declarations, and the
 * files the packages of a workspace have in common, are parsed once) and the last program, which
 * the next one reuses what it can of.
 */
interface ClassicShared {
  readonly sourceFiles: Map<string, unknown>;
  program?: ClassicProgram | undefined;
}

/** The options a parsed file depends on: programs that agree on them share it. */
const PARSE_OPTIONS = ["target", "module", "moduleDetection", "jsx", "moduleResolution"];

/** A compiler host that parses each file once per run, for programs with the same parse options. */
function sharedHost(ts: ClassicTs, options: Loose, shared: ClassicShared): ClassicHost {
  const host = ts.createCompilerHost(options);
  const parse = host.getSourceFile.bind(host);
  const variant = JSON.stringify(PARSE_OPTIONS.map((name) => options[name]));
  host.getSourceFile = (file, languageVersionOrOptions, ...rest) => {
    const key = `${file}\n${variant}\n${JSON.stringify(languageVersionOrOptions)}`;
    let sourceFile = shared.sourceFiles.get(key);
    if (sourceFile === undefined) {
      sourceFile = parse(file, languageVersionOrOptions, ...rest);
      if (sourceFile !== undefined) shared.sourceFiles.set(key, sourceFile);
    }
    return sourceFile;
  };
  return host;
}

/** A file that adds to other modules or to the global scope, whoever imports it. */
const AMBIENT_RE = /\bdeclare\s+(?:module|global)\b/u;

function classicAdapter(ts: ClassicTs, checker: ClassicChecker): TypeAdapter<ClassicType> {
  const flag = (name: string): number => ts.TypeFlags[name] ?? 0;
  const literal = flag("StringLiteral") | flag("NumberLiteral");
  const wide = flag("String") | flag("Number") | flag("BigInt") | flag("StringMapping");
  const nothing = flag("Undefined") | flag("Void");
  const deferred =
    flag("TypeParameter") |
    flag("IndexedAccess") |
    flag("Index") |
    flag("Conditional") |
    flag("Substitution");
  return {
    members: (type) => ((type.flags & flag("Union")) === 0 ? undefined : type.types),
    literal: (type) => ((type.flags & literal) === 0 ? undefined : String(type.value)),
    nonKey(type) {
      if ((type.flags & nothing) !== 0) return "undefined";
      if ((type.flags & flag("Null")) !== 0) return "null";
      return (type.flags & flag("BooleanLiteral")) === 0 ? undefined : type.intrinsicName;
    },
    wide: (type) => (type.flags & wide) !== 0,
    template: (type) =>
      (type.flags & flag("TemplateLiteral")) === 0 ||
      type.texts === undefined ||
      type.types === undefined
        ? undefined
        : { texts: type.texts, types: type.types },
    constraint: (type) =>
      (type.flags & deferred) === 0 ? undefined : checker.getBaseConstraintOfType(type),
    open: (type) => (type.flags & (flag("Any") | flag("Unknown"))) !== 0,
  };
}

const DECLARATION_FILE_RE = /\.d\.[cm]?ts$/u;

/** The shapes of the queries of each of `names`, read in `program`. */
function* readProgram(
  ts: ClassicTs,
  program: ClassicProgram,
  names: readonly string[],
  files: ReadonlyMap<string, readonly TypeQuery[]>,
): Generator<[string, (readonly string[] | undefined)[]]> {
  const checker = program.getTypeChecker();
  const adapter = classicAdapter(ts, checker);
  const takesAll = (node: AstNode, type: ClassicType): boolean => {
    const argument = firstArgument(node);
    const call = argument?.parent;
    if (call === undefined || checker.isTypeAssignableTo === undefined) return false;
    // The parameter before the call's inference: `<TPath extends Keys>(key: TPath)` infers
    // `TPath` as the argument's own type, which says nothing about the keys `t` takes.
    const resolved = checker.getResolvedSignature(call);
    const parameter = (resolved?.target ?? resolved)?.getParameters()[0];
    if (parameter === undefined) return false;
    const declared = checker.getTypeOfSymbolAtLocation(parameter, call);
    return coversParameter(
      adapter,
      declared,
      type,
      (bound, target) => checker.isTypeAssignableTo?.(bound, target) === true,
    );
  };
  for (const name of names) {
    const queries = files.get(name) ?? [];
    const sourceFile = program.getSourceFile(name);
    if (sourceFile === undefined) continue;
    const nodes = nodesAt(
      sourceFile,
      queries.map((query) => query.range),
    );
    yield [
      name,
      nodes.map((node, index) => {
        if (node === undefined) return undefined;
        const type = checker.getTypeAtLocation(node);
        const shapes = shapesOf(adapter, type);
        if (shapes === undefined || queries[index]?.whole !== true) return shapes;
        return takesAll(node, type) ? undefined : shapes;
      }),
    ];
  }
}

/** A reader on the compiler API: one program per tsconfig, of the files asked for. */
function classicReader(ts: ClassicTs, configFile: string, shared: ClassicShared): KeyTypeReader {
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined };
  const parse = (file: string): ClassicConfig | undefined => {
    try {
      return ts.getParsedCommandLineOfConfigFile(file, {}, host);
    } catch {
      return undefined;
    }
  };
  const root = parse(configFile);
  // A solution tsconfig lists its projects in `references`: a file belongs to the one with it.
  let referenced: ClassicConfig[] | undefined;
  const configOf = (file: string): ClassicConfig | undefined => {
    if (root === undefined || root.fileNames.includes(file)) return root;
    referenced ??= (root.projectReferences ?? []).flatMap((reference) => {
      const config = parse(ts.resolveProjectReferencePath(reference));
      return config === undefined ? [] : [config];
    });
    return referenced.find((config) => config.fileNames.includes(file)) ?? root;
  };
  // Declaration files, and files that declare modules or globals: they type what imports nothing.
  const ambient = new Map<ClassicConfig, string[]>();
  const ambientOf = (
    config: ClassicConfig,
    read: (file: string) => string | undefined,
  ): string[] => {
    let files = ambient.get(config);
    if (files === undefined) {
      files = config.fileNames.filter(
        (name) => DECLARATION_FILE_RE.test(name) || AMBIENT_RE.test(read(name) ?? ""),
      );
      ambient.set(config, files);
    }
    return files;
  };
  return {
    shapes(files) {
      const out = new Map<string, (readonly string[] | undefined)[]>();
      const groups = new Map<ClassicConfig, string[]>();
      for (const file of files.keys()) {
        const config = configOf(file);
        if (config !== undefined) groups.set(config, [...(groups.get(config) ?? []), file]);
      }
      for (const [config, names] of groups) {
        const options = { ...config.options, noEmit: true, allowJs: true, skipLibCheck: true };
        const programHost = sharedHost(ts, options, shared);
        const read = (file: string): string | undefined => programHost.readFile(file);
        // Only the files with such keys (and what they import), plus the ambient declarations.
        const program = ts.createProgram({
          rootNames: [...new Set([...names, ...ambientOf(config, read)])],
          options,
          host: programHost,
          oldProgram: shared.program,
          projectReferences: config.projectReferences,
        });
        shared.program = program;
        for (const [name, shapes] of readProgram(ts, program, names, files)) out.set(name, shapes);
      }
      return out;
    },
  };
}

// ── TypeScript 7: the native compiler's API ─────────────────────────────────

interface NativeType {
  readonly flags: number;
  readonly value?: unknown;
  readonly texts?: readonly string[];
  getTypes(): readonly NativeType[] | undefined;
}

interface NativeSignature {
  getTarget(): NativeSignature | undefined;
  getParameters(): readonly unknown[];
}

interface NativeChecker {
  getTypeAtLocation(nodes: readonly AstNode[]): (NativeType | undefined)[];
  getBaseConstraintOfType(type: NativeType): NativeType | undefined;
  getResolvedSignature(node: AstNode): NativeSignature | undefined;
  getTypeOfSymbol(symbol: unknown): NativeType | undefined;
  isTypeAssignableTo(source: NativeType, target: NativeType): boolean;
}

interface NativeProject {
  readonly checker: NativeChecker;
  readonly program: { getSourceFile(file: string): AstNode | undefined };
}

interface NativeApi {
  updateSnapshot(params: { openProjects: string[] }): {
    getProject(configFile: string): NativeProject | undefined;
    getProjects(): readonly NativeProject[];
  };
  close(): void;
}

interface NativeModule {
  readonly API: new (options: { cwd: string }) => NativeApi;
  readonly TypeFlags: Record<string, number>;
}

function nativeAdapter(mod: NativeModule, checker: NativeChecker): TypeAdapter<NativeType> {
  const flag = (name: string): number => mod.TypeFlags[name] ?? 0;
  const literal = flag("StringLiteral") | flag("NumberLiteral");
  const wide = flag("String") | flag("Number") | flag("BigInt") | flag("StringMapping");
  const nothing = flag("Undefined") | flag("Void");
  const deferred =
    flag("TypeParameter") |
    flag("IndexedAccess") |
    flag("Index") |
    flag("Conditional") |
    flag("Substitution");
  return {
    members: (type) => ((type.flags & flag("Union")) === 0 ? undefined : type.getTypes()),
    literal: (type) => ((type.flags & literal) === 0 ? undefined : String(type.value)),
    nonKey(type) {
      if ((type.flags & nothing) !== 0) return "undefined";
      if ((type.flags & flag("Null")) !== 0) return "null";
      return (type.flags & flag("BooleanLiteral")) === 0 ? undefined : String(type.value);
    },
    wide: (type) => (type.flags & wide) !== 0,
    template(type) {
      if ((type.flags & flag("TemplateLiteral")) === 0 || type.texts === undefined)
        return undefined;
      const types = type.getTypes();
      return types === undefined ? undefined : { texts: type.texts, types };
    },
    constraint: (type) =>
      (type.flags & deferred) === 0 ? undefined : checker.getBaseConstraintOfType(type),
    open: (type) => (type.flags & (flag("Any") | flag("Unknown"))) !== 0,
  };
}

const TRAILING_COMMA_RE = /,(?=\s*[\]}])/gu;
/** A JSON string, or a comment: strings are matched first, so `//` and `/*` inside one stay. */
const STRING_OR_COMMENT_RE = /"(?:[^"\\]|\\.)*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu;

/** The tsconfig files `configFile` lists in `references` (a solution tsconfig). */
function referencedConfigs(configFile: string): string[] {
  try {
    const text = readFileSync(configFile, "utf8")
      .replaceAll(STRING_OR_COMMENT_RE, (match) => (match.startsWith('"') ? match : ""))
      .replaceAll(TRAILING_COMMA_RE, "");
    const references = field(JSON.parse(text), "references");
    if (!Array.isArray(references)) return [];
    return references.flatMap((reference) => {
      const target = field(reference, "path");
      if (typeof target !== "string") return [];
      const full = path.resolve(path.dirname(configFile), target);
      return [full.endsWith(".json") ? full : path.join(full, "tsconfig.json")];
    });
  } catch {
    return [];
  }
}

/** A reader on the native compiler: the project, and the projects it references, opened once. */
function nativeReader(mod: NativeModule, api: NativeApi, configFile: string): KeyTypeReader {
  let projects: readonly NativeProject[] | undefined;
  const open = (): readonly NativeProject[] => {
    const configs = [configFile, ...referencedConfigs(configFile)];
    const snapshot = api.updateSnapshot({ openProjects: configs });
    return configs.flatMap((config) => snapshot.getProject(config) ?? []);
  };
  return {
    shapes(files) {
      projects ??= open();
      const out = new Map<string, (readonly string[] | undefined)[]>();
      for (const [name, queries] of files) {
        for (const project of projects) {
          const sourceFile = project.program.getSourceFile(name);
          if (sourceFile === undefined) continue;
          const { checker } = project;
          const adapter = nativeAdapter(mod, checker);
          const nodes = nodesAt(
            sourceFile,
            queries.map((query) => query.range),
          );
          const present = nodes.flatMap((node) => node ?? []);
          const types = checker.getTypeAtLocation(present);
          const typeOf = new Map(present.map((node, index) => [node, types[index]]));
          const takesAll = (node: AstNode, type: NativeType): boolean => {
            const call = firstArgument(node)?.parent;
            if (call === undefined) return false;
            // The parameter before the call's inference, as in the compiler API's reader.
            const resolved = checker.getResolvedSignature(call);
            const parameter = (resolved?.getTarget() ?? resolved)?.getParameters()[0];
            const declared =
              parameter === undefined ? undefined : checker.getTypeOfSymbol(parameter);
            if (declared === undefined) return false;
            return coversParameter(adapter, declared, type, (bound, target) =>
              checker.isTypeAssignableTo(bound, target),
            );
          };
          out.set(
            name,
            nodes.map((node, index) => {
              const type = node === undefined ? undefined : typeOf.get(node);
              if (node === undefined || type === undefined) return undefined;
              const shapes = shapesOf(adapter, type);
              if (shapes === undefined || queries[index]?.whole !== true) return shapes;
              return takesAll(node, type) ? undefined : shapes;
            }),
          );
          break;
        }
      }
      return out;
    },
  };
}

// ── Loading the project's TypeScript ────────────────────────────────────────

/** The `typescript` package the project resolves, else the one next to this CLI. */
function locateTypeScript(root: string): { require: NodeJS.Require; major: number } | undefined {
  for (const from of [path.join(root, "package.json"), import.meta.url]) {
    try {
      const require = createRequire(from);
      const manifest: unknown = JSON.parse(
        readFileSync(require.resolve("typescript/package.json"), "utf8"),
      );
      const version = field(manifest, "version");
      if (typeof version === "string") return { require, major: Number(version.split(".")[0]) };
    } catch {
      // Not installed there.
    }
  }
  return undefined;
}

/**
 * `tsconfig.json`, else `jsconfig.json`, in `root` or the nearest directory above it, up to the
 * repository's root.
 */
function findConfigFile(root: string): string | undefined {
  let dir = root;
  for (;;) {
    for (const name of ["tsconfig.json", "jsconfig.json"]) {
      const file = path.join(dir, name);
      if (existsSync(file)) return file;
    }
    // A tsconfig above the repository is another project's.
    if (existsSync(path.join(dir, ".git"))) return undefined;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/**
 * The TypeScript programs of one run, kept so the projects of a workspace that share a tsconfig
 * or a compiler load them once. `close()` it when the run is done: the native compiler is a
 * process.
 */
export interface KeyTypeSession {
  /** @internal */
  readonly readers: Map<string, KeyTypeReader | undefined>;
  /** @internal */
  readonly natives: Map<string, NativeApi>;
  /** @internal What the programs of one compiler module share. */
  readonly classic: Map<unknown, ClassicShared>;
  /** @internal Notices already given. */
  readonly noticed: Set<string>;
  /** Stops the compilers the session started. */
  close(): void;
}

/**
 * Start a session for {@link resolveTypedKeys}.
 *
 * @returns A session; nothing is loaded until a project needs a type.
 */
export function createKeyTypeSession(): KeyTypeSession {
  const natives = new Map<string, NativeApi>();
  const readers = new Map<string, KeyTypeReader | undefined>();
  const classic = new Map<unknown, ClassicShared>();
  return {
    readers,
    natives,
    classic,
    noticed: new Set(),
    close() {
      for (const api of natives.values()) {
        try {
          api.close();
        } catch {
          // Already gone.
        }
      }
      natives.clear();
      readers.clear();
      classic.clear();
    },
  };
}

type Debug = ((message: string) => void) | undefined;

interface Sinks {
  readonly onDebug?: Debug;
  /** A line for the user whatever the verbosity: types that should have been read were not. */
  readonly onNotice?: Debug;
}

/** The reader of `configFile`, on the compiler the project resolves; `undefined` without one. */
async function loadReader(
  session: KeyTypeSession,
  root: string,
  configFile: string,
  { onDebug, onNotice }: Sinks,
): Promise<KeyTypeReader | undefined> {
  const found = locateTypeScript(root);
  if (found === undefined) {
    notice(session, onNotice, "typescript is not installed");
    return undefined;
  }
  onDebug?.(`Key types: reading ${configFile} (TypeScript ${found.major}).`);
  if (found.major < 7) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the compiler API, as far as it is read here
    const ts = found.require("typescript") as ClassicTs;
    let shared = session.classic.get(ts);
    if (shared === undefined) {
      shared = { sourceFiles: new Map() };
      session.classic.set(ts, shared);
    }
    return classicReader(ts, configFile, shared);
  }
  const entry = found.require.resolve("typescript/unstable/sync");
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the native compiler's API, as far as it is read here
  const mod = (await import(pathToFileURL(entry).href)) as NativeModule;
  let api = session.natives.get(entry);
  if (api === undefined) {
    api = new mod.API({ cwd: path.dirname(configFile) });
    session.natives.set(entry, api);
  }
  return nativeReader(mod, api, configFile);
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Says once per run why keys built from variables are resolved by their syntax alone. */
function notice(session: KeyTypeSession, onNotice: Debug, reason: string): void {
  if (session.noticed.has(reason)) return;
  session.noticed.add(reason);
  onNotice?.(
    `TypeScript types were not read (${reason}): keys built from variables are resolved by their syntax alone. Set "keyTypes": false to check without types.`,
  );
}

async function openReader(
  session: KeyTypeSession,
  root: string,
  tsconfig: string | undefined,
  sinks: Sinks,
): Promise<KeyTypeReader | undefined> {
  const configFile = tsconfig === undefined ? findConfigFile(root) : path.resolve(root, tsconfig);
  if (configFile === undefined || !existsSync(configFile)) {
    // A project with no tsconfig is not a TypeScript project; a named one that is missing is a mistake.
    if (tsconfig === undefined) sinks.onDebug?.(`Key types: no tsconfig.json for ${root}.`);
    else notice(session, sinks.onNotice, `"tsconfig" names ${tsconfig}, which does not exist`);
    return undefined;
  }
  if (session.readers.has(configFile)) return session.readers.get(configFile);
  let reader: KeyTypeReader | undefined;
  try {
    reader = await loadReader(session, root, configFile, sinks);
  } catch (error) {
    notice(session, sinks.onNotice, `TypeScript did not load: ${messageOf(error)}`);
  }
  session.readers.set(configFile, reader);
  return reader;
}

// ── Resolving the requests ──────────────────────────────────────────────────

const rangeKey = (range: Range): string => `${range[0]}:${range[1]}`;
const WILD_RUN_RE = /\uE000+/gu;

interface Resolved {
  readonly references: ExtractedKeyRef[];
  readonly dynamicPrefixes: Set<string>;
  readonly dynamicPatterns: Set<string>;
  readonly dynamicKeys: Map<string, DynamicKeyFinding>;
  /** Lines whose `typedintl-ignore-next-line` silenced a key that stayed unresolved. */
  readonly silencedLines: Set<number>;
  /** What the requests give with no type read, where the types give less. */
  readonly narrowedPrefixes: Set<string>;
  readonly narrowedPatterns: Set<string>;
}

type ShapeKind = "key" | "pattern" | "prefix" | "unresolved";

/** What a key shape is to the check, and the key, pattern or prefix it gives. */
function classify(request: TypedKeyRequest, raw: string): { kind: ShapeKind; text: string } {
  const shape = raw.replaceAll(WILD_RUN_RE, WILD);
  const wildAt = shape.indexOf(WILD);
  if (wildAt === -1) return { kind: "key", text: shape };
  if (request.patterns && shape !== WILD) {
    return { kind: "pattern", text: joinPrefix(request.prefix, shape.replaceAll(WILD, "*")) };
  }
  if (!request.patterns && wildAt > 0) {
    return { kind: "prefix", text: joinPrefix(request.prefix, shape.slice(0, wildAt)) };
  }
  return { kind: "unresolved", text: "" };
}

/** The static texts of `request` and, between them, the shapes of its expressions. */
function requestShapes(
  request: TypedKeyRequest,
  shapesAt: (range: Range) => readonly string[] | undefined,
): { texts: string[]; shapes: readonly string[] } {
  const whole = request.parts.length === 1;
  const texts: string[] = [""];
  const holes: (readonly string[])[] = [];
  for (const part of request.parts) {
    if (typeof part === "string") {
      texts[texts.length - 1] += part;
      continue;
    }
    const shapes = shapesAt(part) ?? [WILD];
    // `t(key)` with `key: Key | undefined`: only its strings are keys.
    const usable = whole
      ? shapes.filter((shape) => !shape.startsWith(NON_KEY))
      : shapes.map((shape) => shape.replaceAll(NON_KEY, ""));
    holes.push(usable.length > 0 ? usable : [WILD]);
    texts.push("");
  }
  const unknown = holes.map(() => [WILD]);
  return { texts, shapes: product(texts, holes) ?? product(texts, unknown) ?? [] };
}

/**
 * The reference of a key the types give. On a `typedintl-ignore-next-line` line the comment
 * silences it if it is undefined, as it does a key that stays dynamic.
 */
function typedReference(request: TypedKeyRequest, text: string): ExtractedKeyRef {
  const { finding } = request;
  const key = joinPrefix(request.prefix, text);
  return finding?.suppressed === true
    ? { ...request.ref, key, typed: true, silenced: finding.line }
    : { ...request.ref, key, typed: true };
}

/** Add what `request` resolves to, given the shapes of its expressions (none: all unknown). */
function resolveRequest(
  request: TypedKeyRequest,
  shapesAt: (range: Range) => readonly string[] | undefined,
  out: Resolved,
): void {
  const { texts, shapes } = requestShapes(request, shapesAt);
  let unresolved = false;
  const prefixes = new Set<string>();
  const patterns = new Set<string>();
  for (const raw of new Set(shapes)) {
    const { kind, text } = classify(request, raw);
    if (kind === "key") {
      if (text.length > 0) out.references.push(typedReference(request, text));
    } else if (kind === "pattern") patterns.add(text);
    else if (kind === "prefix") prefixes.add(text);
    else unresolved = true;
  }
  for (const prefix of prefixes) out.dynamicPrefixes.add(prefix);
  for (const pattern of patterns) out.dynamicPatterns.add(pattern);
  // A scan alone takes every key under the template's static text for used; the types say less.
  const untyped = classify(request, texts.join(WILD));
  if (untyped.kind === "prefix" && !prefixes.has(untyped.text)) {
    out.narrowedPrefixes.add(untyped.text);
  } else if (untyped.kind === "pattern" && !patterns.has(untyped.text)) {
    out.narrowedPatterns.add(untyped.text);
  }
  const { finding } = request;
  if (!unresolved || finding === undefined) return;
  if (finding.suppressed === true) out.silencedLines.add(finding.line);
  else out.dynamicKeys.set(`${finding.line}:${finding.column}`, finding);
}

const byPosition = (left: DynamicKeyFinding, right: DynamicKeyFinding): number =>
  left.line - right.line || left.column - right.column;

/** Options of {@link resolveTypedKeys}. */
export interface KeyTypeOptions {
  /** The project's directory; without it (an in-memory project) no type is read. */
  readonly root?: string | undefined;
  /** Read types at all (config `keyTypes`). */
  readonly enabled: boolean;
  /** The tsconfig to read, relative to `root` (config `tsconfig`). Default: the nearest one. */
  readonly tsconfig?: string | undefined;
  /** The run's compilers; without one the call loads and stops its own. */
  readonly session?: KeyTypeSession | undefined;
  readonly onDebug?: Debug;
  /** Told, once per session, when types that should have been read could not be. */
  readonly onNotice?: Debug;
}

/** What {@link resolveTypedKeys} gives. */
export interface TypedKeyResult {
  /** The scans, with nothing left in `typedKeys`. */
  readonly scans: readonly FileScanResult[];
  /** Types were read: a key that stays dynamic is one no type bounds. */
  readonly read: boolean;
}

type Shapes = Map<string, (readonly string[] | undefined)[]>;

/** The expressions of one scan to read the types of, each once. */
function queriesOf(requests: readonly TypedKeyRequest[]): TypeQuery[] {
  const seen = new Map<string, TypeQuery>();
  for (const request of requests) {
    const whole = request.parts.length === 1;
    for (const part of request.parts) {
      if (typeof part === "string") continue;
      const known = seen.get(rangeKey(part));
      if (known === undefined || (whole && !known.whole)) {
        seen.set(rangeKey(part), { range: part, whole });
      }
    }
  }
  return [...seen.values()];
}

/** The shapes of `queries`, read with the project's compiler; `undefined` when none can be. */
async function readShapes(
  queries: ReadonlyMap<string, readonly TypeQuery[]>,
  root: string,
  options: KeyTypeOptions,
): Promise<Shapes | undefined> {
  const session = options.session ?? createKeyTypeSession();
  try {
    const reader = await openReader(session, root, options.tsconfig, options);
    if (reader === undefined) return undefined;
    const started = performance.now();
    const shapes = reader.shapes(queries);
    options.onDebug?.(
      `Key types: read ${queries.size} file(s) in ${Math.round(performance.now() - started)} ms.`,
    );
    return shapes;
  } catch (error) {
    notice(session, options.onNotice, `reading them failed: ${messageOf(error)}`);
    return undefined;
  } finally {
    if (options.session === undefined) session.close();
  }
}

/** `scan` with its typed keys resolved by `found`, the shapes of `queries` in their order. */
function resolveScan(
  scan: FileScanResult,
  requests: readonly TypedKeyRequest[],
  queries: readonly TypeQuery[],
  found: readonly (readonly string[] | undefined)[] | undefined,
): FileScanResult {
  const index = new Map(queries.map((query, at) => [rangeKey(query.range), at]));
  const shapesAt = (range: Range): readonly string[] | undefined => {
    const at = index.get(rangeKey(range));
    return at === undefined ? undefined : found?.[at];
  };
  const out: Resolved = {
    references: [...scan.references],
    dynamicPrefixes: new Set(scan.dynamicPrefixes),
    dynamicPatterns: new Set(scan.dynamicPatterns),
    dynamicKeys: new Map(),
    silencedLines: new Set(),
    narrowedPrefixes: new Set(),
    narrowedPatterns: new Set(),
  };
  for (const request of requests) resolveRequest(request, shapesAt, out);
  const { typedKeys: _resolved, ...rest } = scan;
  return {
    ...rest,
    references: out.references,
    dynamicPrefixes: [...out.dynamicPrefixes],
    dynamicPatterns: [...out.dynamicPatterns],
    ...(out.narrowedPrefixes.size === 0 ? {} : { narrowedPrefixes: [...out.narrowedPrefixes] }),
    ...(out.narrowedPatterns.size === 0 ? {} : { narrowedPatterns: [...out.narrowedPatterns] }),
    dynamicKeys:
      out.dynamicKeys.size === 0
        ? scan.dynamicKeys
        : [...scan.dynamicKeys, ...out.dynamicKeys.values()].toSorted(byPosition),
    ...(scan.suppressions === undefined
      ? {}
      : {
          suppressions: scan.suppressions.map((comment) =>
            !comment.used && out.silencedLines.has(comment.silences)
              ? { ...comment, used: true }
              : comment,
          ),
        }),
  };
}

/**
 * Resolve the key arguments the scanner left for the type checker
 * ({@link FileScanResult.typedKeys}): a key whose expressions have finite string types becomes
 * one reference per string, and what stays unknown becomes the dynamic prefix, pattern or
 * dynamic key a scan alone reports. TypeScript is loaded only when a scan has such a key.
 *
 * @param scans - Scans made with `deferKeyTypes`.
 * @param options - Where the project is and whether to read types.
 * @returns The scans, with nothing left in `typedKeys`, and whether types were read.
 */
export async function resolveTypedKeys(
  scans: readonly FileScanResult[],
  options: KeyTypeOptions,
): Promise<TypedKeyResult> {
  // Nothing to resolve: no compiler is loaded, and a hint may still name the types.
  if (!scans.some((scan) => scan.typedKeys !== undefined)) {
    return { scans, read: options.enabled && options.root !== undefined };
  }
  const { root } = options;
  // The compilers name files with forward slashes, on Windows too.
  const fileOf = (scan: FileScanResult): string =>
    root === undefined ? scan.file : path.resolve(root, scan.file).replaceAll("\\", "/");
  const queries = new Map<string, TypeQuery[]>();
  let shapes: Shapes | undefined;
  if (options.enabled && root !== undefined) {
    for (const scan of scans) {
      if (scan.typedKeys !== undefined) queries.set(fileOf(scan), queriesOf(scan.typedKeys));
    }
    shapes = await readShapes(queries, root, options);
  }
  const resolved = scans.map((scan) =>
    scan.typedKeys === undefined
      ? scan
      : resolveScan(
          scan,
          scan.typedKeys,
          queries.get(fileOf(scan)) ?? [],
          shapes?.get(fileOf(scan)),
        ),
  );
  return { scans: resolved, read: shapes !== undefined };
}
