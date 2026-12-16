import path from "node:path";
import type {
  DynamicKeyFinding,
  EncoderArgument,
  EncoderCodeUse,
  EncoderRef,
  ExportedValue,
  ExtractedKeyRef,
  FileScanResult,
  ImportRef,
} from "./scanner.js";

const SOURCE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/u;
const ALIAS_HEAD_RE = /^\W+/u;
const INDEX_SUFFIX = "/index";

/** `src/lib/forms.ts` and `src/lib/forms/index.tsx` as the module paths an import names. */
function modulePaths(file: string): string[] {
  const stem = file.replaceAll("\\", "/").replace(SOURCE_EXT_RE, "");
  return stem.endsWith(INDEX_SUFFIX) ? [stem, stem.slice(0, -INDEX_SUFFIX.length)] : [stem];
}

/** A value a module exports, with the file that defines it. */
interface ResolvedExport {
  readonly file: string;
  readonly value: ExportedValue;
}

const NONE: readonly ResolvedExport[] = [];

/**
 * Resolves imports between the scanned files: an import names a module by a relative path, or by a
 * path alias (`@/lib/forms`) matched against the end of a scanned file's path. Only what the
 * scanner lists is followed: encoders, code strings and encoder-taking functions.
 */
class ModuleGraph {
  /** Files that export or re-export anything, by module path. */
  private readonly byPath = new Map<string, FileScanResult[]>();
  private readonly resolved = new Map<string, readonly FileScanResult[]>();
  /** Each file's own exports by name, built on first use. */
  private readonly ownExports = new Map<FileScanResult, Map<string, ExportedValue>>();
  /** What each `file` + export name is; an entry being computed is empty (a re-export cycle). */
  private readonly exports = new Map<string, readonly ResolvedExport[]>();

  constructor(scans: readonly FileScanResult[]) {
    for (const scan of scans) {
      if (scan.exports.length === 0 && scan.reExports.length === 0) continue;
      for (const modulePath of modulePaths(scan.file)) {
        const files = this.byPath.get(modulePath);
        if (files === undefined) this.byPath.set(modulePath, [scan]);
        else files.push(scan);
      }
    }
  }

  /** The scanned files `source`, imported from `from`, may be. */
  private modules(from: string, source: string): readonly FileScanResult[] {
    const cacheKey = `${path.posix.dirname(from)}\0${source}`;
    let found = this.resolved.get(cacheKey);
    if (found === undefined) {
      found = this.lookup(from, source);
      this.resolved.set(cacheKey, found);
    }
    return found;
  }

  private lookup(from: string, source: string): readonly FileScanResult[] {
    const spec = source.replace(SOURCE_EXT_RE, "");
    if (spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../")) {
      const dir = path.posix.dirname(from.replaceAll("\\", "/"));
      return this.byPath.get(path.posix.join(dir, spec)) ?? [];
    }
    // A path alias or package: drop its first segment (`@`, `~`, `#app`, the package name) and
    // match the rest against the end of each module path.
    const slash = spec.indexOf("/");
    const tail = slash === -1 ? spec.replace(ALIAS_HEAD_RE, "") : spec.slice(slash + 1);
    if (tail.length === 0) return [];
    const out: FileScanResult[] = [];
    for (const [modulePath, files] of this.byPath) {
      if (modulePath === tail || modulePath.endsWith(`/${tail}`)) out.push(...files);
    }
    return out;
  }

  private ownExport(file: FileScanResult, name: string): ExportedValue | undefined {
    let own = this.ownExports.get(file);
    if (own === undefined) {
      own = new Map(file.exports.map((entry) => [entry.name, entry.value]));
      this.ownExports.set(file, own);
    }
    return own.get(name);
  }

  /** What `file` exports as `name`, directly or through re-exports. */
  private exported(file: FileScanResult, name: string): readonly ResolvedExport[] {
    const cacheKey = `${file.file}\0${name}`;
    const cached = this.exports.get(cacheKey);
    if (cached !== undefined) return cached;
    const own = this.ownExport(file, name);
    if (own !== undefined) {
      const found = [{ file: file.file, value: own }];
      this.exports.set(cacheKey, found);
      return found;
    }
    const out: ResolvedExport[] = [];
    this.exports.set(cacheKey, out);
    for (const reExport of file.reExports) {
      const star = reExport.imported === "*";
      // `export *` re-exports every name but `default`.
      if (star ? name === "default" : reExport.name !== name) continue;
      for (const target of this.modules(file.file, reExport.source)) {
        out.push(...this.exported(target, star ? name : reExport.imported));
      }
    }
    return out;
  }

  /** What the import `ref`, in `from`, may be. */
  imported(from: string, ref: ImportRef): readonly ResolvedExport[] {
    const targets = this.modules(from, ref.source);
    if (targets.length === 0) return NONE;
    const out: ResolvedExport[] = [];
    for (const target of targets) out.push(...this.exported(target, ref.imported));
    return out;
  }
}

/** Every name a value of `kind` is exported under, directly or renamed by a re-export. */
function exportNames(scans: readonly FileScanResult[], kind: ExportedValue["kind"]): Set<string> {
  const names = new Set<string>();
  for (const scan of scans) {
    for (const entry of scan.exports) if (entry.value.kind === kind) names.add(entry.name);
  }
  let grew = names.size > 0;
  while (grew) {
    grew = false;
    for (const scan of scans) {
      for (const { imported, name } of scan.reExports) {
        if (imported !== "*" && names.has(imported) && !names.has(name)) {
          names.add(name);
          grew = true;
        }
      }
    }
  }
  return names;
}

const paramKey = (file: string, fn: number, param: number): string => `${file}\0${fn}\0${param}`;

/** Parameter `to` is handed every encoder parameter `from` is. */
interface ParamEdge {
  readonly to: string;
  readonly from: string;
}

/** Joins encoder codes to the encoders they are passed to, across the scanned files. */
class EncoderLinker {
  private readonly graph: ModuleGraph;
  private readonly encoderNames: Set<string>;
  private readonly stringNames: Set<string>;
  /** Prefixes of the encoders each function parameter is handed (`undefined`: not static). */
  private readonly paramPrefixes = new Map<string, Set<string | undefined>>();

  constructor(scans: readonly FileScanResult[]) {
    this.graph = new ModuleGraph(scans);
    this.encoderNames = exportNames(scans, "encoder");
    this.stringNames = exportNames(scans, "string");
    this.collectParamPrefixes(scans);
  }

  /** The prefixes of an encoder `ref` in `file` names; several when an import is ambiguous. */
  private prefixesOf(file: string, ref: EncoderRef): ReadonlySet<string | undefined> {
    if (ref.kind === "prefix") return new Set([ref.prefix]);
    if (ref.kind === "param")
      return this.paramPrefixes.get(paramKey(file, ref.fn, ref.param)) ?? new Set();
    const out = new Set<string | undefined>();
    if (!this.encoderNames.has(ref.imported)) return out;
    for (const { value } of this.graph.imported(file, ref)) {
      if (value.kind === "encoder") out.add(value.prefix);
    }
    return out;
  }

  /**
   * The encoders each function parameter is handed, at every call site of the batch: an encoder
   * passed on from another function's parameter adds that parameter's encoders, until nothing
   * changes (helpers may call each other in a cycle).
   */
  private collectParamPrefixes(scans: readonly FileScanResult[]): void {
    const functionNames = exportNames(scans, "function");
    const edges: ParamEdge[] = [];
    for (const scan of scans) {
      for (const { callee, param, encoder } of scan.encoderArguments) {
        if (encoder.kind === "import" && !this.encoderNames.has(encoder.imported)) continue;
        const from =
          encoder.kind === "param" ? paramKey(scan.file, encoder.fn, encoder.param) : undefined;
        const prefixes = from === undefined ? this.prefixesOf(scan.file, encoder) : [];
        for (const to of this.paramsAt(scan.file, callee, param, functionNames)) {
          if (from !== undefined) edges.push({ to, from });
          this.addPrefixes(to, prefixes);
        }
      }
    }
    let grew = edges.length > 0;
    while (grew) {
      grew = false;
      for (const { to, from } of edges) {
        const before = this.paramPrefixes.get(to)?.size ?? 0;
        if (this.addPrefixes(to, this.paramPrefixes.get(from) ?? []).size > before) grew = true;
      }
    }
  }

  /** The parameter keys argument `param` of a call to `callee`, in `file`, lands on. */
  private paramsAt(
    file: string,
    callee: EncoderArgument["callee"],
    param: number,
    functionNames: ReadonlySet<string>,
  ): string[] {
    if (callee.kind === "local") return [paramKey(file, callee.fn, param)];
    if (!functionNames.has(callee.imported)) return [];
    const out: string[] = [];
    for (const target of this.graph.imported(file, callee)) {
      if (target.value.kind === "function") out.push(paramKey(target.file, target.value.fn, param));
    }
    return out;
  }

  private addPrefixes(
    key: string,
    prefixes: Iterable<string | undefined>,
  ): Set<string | undefined> {
    let set = this.paramPrefixes.get(key);
    if (set === undefined) {
      set = new Set();
      this.paramPrefixes.set(key, set);
    }
    for (const prefix of prefixes) set.add(prefix);
    return set;
  }

  /** Whether `use` may resolve: its encoder is a static prefix, an encoder export or a parameter handed one. */
  private relevant(file: string, use: EncoderCodeUse): boolean {
    const { encoder } = use;
    if (encoder.kind === "prefix") return true;
    if (encoder.kind === "import") return this.encoderNames.has(encoder.imported);
    return this.paramPrefixes.has(paramKey(file, encoder.fn, encoder.param));
  }

  /** The strings the import `ref`, in `file`, may be. */
  private strings(file: string, ref: ImportRef): string[] {
    if (!this.stringNames.has(ref.imported)) return [];
    const out: string[] = [];
    for (const { value } of this.graph.imported(file, ref)) {
      if (value.kind === "string") out.push(value.value);
    }
    return out;
  }

  /** `scan` with the codes its encoder uses resolve to added to its references. */
  link(scan: FileScanResult): FileScanResult {
    const uses = scan.encoderCodes.filter((use) => this.relevant(scan.file, use));
    if (uses.length === 0) return scan;
    const references = [...scan.references];
    const dynamicPrefixes = [...scan.dynamicPrefixes];
    const dynamicKeys = [...scan.dynamicKeys];
    for (const use of uses) {
      const prefixes = this.encoderPrefixes(scan.file, use, dynamicKeys);
      if (prefixes.length === 0) continue;
      const { code } = use;
      if (code.kind === "lead") {
        for (const prefix of prefixes) dynamicPrefixes.push(joinKey(prefix, code.code));
        continue;
      }
      let codes: readonly string[] = [];
      if (code.kind === "static") codes = [code.code];
      else if (code.kind === "const") codes = this.strings(scan.file, code);
      if (codes.length === 0 && use.unresolved !== undefined) dynamicKeys.push(use.unresolved);
      for (const prefix of prefixes) {
        for (const value of codes) references.push(reference(use, joinKey(prefix, value)));
      }
    }
    return { ...scan, references, dynamicPrefixes, dynamicKeys };
  }

  /**
   * The static prefixes `use` is encoded under. An import matching encoders of different prefixes
   * is reported as a dynamic key; a parameter handed several encoders uses each one's prefix.
   * Encoders whose own prefix is not static were reported where they are created.
   */
  private encoderPrefixes(
    file: string,
    use: EncoderCodeUse,
    dynamicKeys: DynamicKeyFinding[],
  ): string[] {
    const prefixes = this.prefixesOf(file, use.encoder);
    if (use.encoder.kind === "import" && prefixes.size > 1) {
      dynamicKeys.push(ambiguousImport(use, use.encoder));
      return [];
    }
    const out: string[] = [];
    for (const prefix of prefixes) if (prefix !== undefined) out.push(prefix);
    return out;
  }
}

const joinKey = (prefix: string, code: string): string =>
  prefix.length > 0 ? `${prefix}.${code}` : code;

function reference(use: EncoderCodeUse, key: string): ExtractedKeyRef {
  const { file, line, column, params } = use;
  return { kind: "key", key, file, line, column, ...(params ? { params } : {}) };
}

function ambiguousImport(use: EncoderCodeUse, encoder: ImportRef): DynamicKeyFinding {
  const { file, line, column } = use;
  return {
    reason: "encoder",
    expression: `${encoder.imported} from "${encoder.source}"`,
    file,
    line,
    column,
  };
}

/**
 * Codes passed to form error encoders that only the whole batch resolves, added to the references
 * of the file that passes them:
 *
 * - a call through an imported encoder is matched with the encoder the imported module exports
 *   (following re-exports and barrels), under that encoder's prefix;
 * - a call through a named function's parameter (`function f(raise: typeof error) { raise("a") }`)
 *   is used under the prefix of every encoder passed to that parameter, at each call site of the
 *   batch, in the same file or through an import;
 * - an imported `const` code (`error(REASON)`) is read from the module that exports it.
 *
 * An import that matches encoders of different prefixes, and a code that cannot be resolved once
 * its encoder is, are reported as dynamic keys; calls through an encoder whose own prefix is not
 * static were reported where it is created.
 *
 * @param scans - Every scanned file of the project.
 * @returns The scans, with the codes used through those encoders added.
 */
export function linkEncoderCodes(scans: FileScanResult[]): FileScanResult[] {
  if (!scans.some((scan) => scan.encoderCodes.length > 0)) return scans;
  const linker = new EncoderLinker(scans);
  return scans.map((scan) => linker.link(scan));
}
