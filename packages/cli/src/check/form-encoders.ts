import path from "node:path";
import type { DynamicKeyFinding, FileScanResult, ImportedEncoderCall } from "./scanner.js";

const SOURCE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/u;
const ALIAS_HEAD_RE = /^\W+/u;
const INDEX_SUFFIX = "/index";

/** `src/lib/forms.ts` and `src/lib/forms/index.tsx` as the module paths an import names. */
function modulePaths(file: string): string[] {
  const stem = file.replaceAll("\\", "/").replace(SOURCE_EXT_RE, "");
  return stem.endsWith(INDEX_SUFFIX) ? [stem, stem.slice(0, -INDEX_SUFFIX.length)] : [stem];
}

/**
 * Resolves imports of `formErrors<…>()` encoders between the scanned files: an import names a
 * module by a relative path, or by a path alias (`@/lib/forms`) matched against the end of a
 * scanned file's path.
 */
class EncoderGraph {
  /** Files that export or re-export anything, by module path. */
  private readonly byPath = new Map<string, FileScanResult[]>();
  private readonly resolved = new Map<string, readonly FileScanResult[]>();
  /** Prefixes of each `file` + export name; an entry being computed is empty (a re-export cycle). */
  private readonly exports = new Map<string, ReadonlySet<string | undefined>>();

  constructor(scans: readonly FileScanResult[]) {
    for (const scan of scans) {
      if (scan.formEncoders.length === 0 && scan.formEncoderReExports.length === 0) continue;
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

  /**
   * The prefixes of the encoder `file` exports as `name`, directly or through re-exports
   * (`undefined` for an encoder whose prefix is not static).
   */
  private exportedPrefixes(file: FileScanResult, name: string): ReadonlySet<string | undefined> {
    const cacheKey = `${file.file}\0${name}`;
    const cached = this.exports.get(cacheKey);
    if (cached !== undefined) return cached;
    const out = new Set<string | undefined>();
    this.exports.set(cacheKey, out);
    const own = file.formEncoders.find((encoder) => encoder.name === name);
    if (own !== undefined) {
      out.add(own.prefix);
      return out;
    }
    for (const reExport of file.formEncoderReExports) {
      const star = reExport.imported === "*";
      // `export *` re-exports every name but `default`.
      if (star ? name === "default" : reExport.name !== name) continue;
      for (const target of this.modules(file.file, reExport.source)) {
        for (const prefix of this.exportedPrefixes(target, star ? name : reExport.imported)) {
          out.add(prefix);
        }
      }
    }
    return out;
  }

  /** The prefixes of the encoder an import names. */
  importedPrefixes(call: ImportedEncoderCall): Set<string | undefined> {
    const out = new Set<string | undefined>();
    for (const target of this.modules(call.file, call.source)) {
      for (const prefix of this.exportedPrefixes(target, call.imported)) out.add(prefix);
    }
    return out;
  }
}

/** Every name an encoder is exported under, directly or renamed by a re-export. */
function encoderExportNames(scans: readonly FileScanResult[]): Set<string> {
  const names = new Set<string>();
  for (const scan of scans) {
    for (const encoder of scan.formEncoders) names.add(encoder.name);
  }
  let grew = names.size > 0;
  while (grew) {
    grew = false;
    for (const scan of scans) {
      for (const { imported, name } of scan.formEncoderReExports) {
        if (imported !== "*" && names.has(imported) && !names.has(name)) {
          names.add(name);
          grew = true;
        }
      }
    }
  }
  return names;
}

/**
 * Codes used through encoders that other files of the batch export: each call through an import
 * is matched with the encoder the imported module exports (following re-exports and barrels), and
 * its code is added to the importing file's references under that encoder's prefix. An import that
 * matches encoders of different prefixes is reported as a dynamic key; calls through an encoder
 * whose own prefix is not static were reported where it is created.
 *
 * @param scans - Every scanned file of the project.
 * @returns The scans, with the codes used through imported encoders added.
 */
export function linkImportedEncoders(scans: FileScanResult[]): FileScanResult[] {
  const names = encoderExportNames(scans);
  if (names.size === 0) return scans;
  const graph = new EncoderGraph(scans);
  return scans.map((scan) => {
    const calls = scan.importedEncoderCalls.filter((call) => names.has(call.imported));
    return calls.length === 0 ? scan : linkCalls(scan, calls, graph);
  });
}

function linkCalls(
  scan: FileScanResult,
  calls: readonly ImportedEncoderCall[],
  graph: EncoderGraph,
): FileScanResult {
  const references = [...scan.references];
  const dynamicPrefixes = [...scan.dynamicPrefixes];
  const dynamicKeys = [...scan.dynamicKeys];
  for (const call of calls) {
    const [prefix, ...others] = graph.importedPrefixes(call);
    if (others.length > 0) dynamicKeys.push(ambiguousImport(call));
    if (prefix === undefined || others.length > 0) continue;
    const key = prefix.length > 0 ? `${prefix}.${call.code}` : call.code;
    if (call.dynamic) {
      dynamicPrefixes.push(key);
      continue;
    }
    const { file, line, column, params } = call;
    references.push({ kind: "key", key, file, line, column, ...(params ? { params } : {}) });
  }
  return { ...scan, references, dynamicPrefixes, dynamicKeys };
}

function ambiguousImport(call: ImportedEncoderCall): DynamicKeyFinding {
  const { file, line, column } = call;
  return {
    reason: "encoder",
    expression: `${call.imported} from "${call.source}"`,
    file,
    line,
    column,
  };
}
