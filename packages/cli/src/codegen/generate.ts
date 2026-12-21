import {
  toRegistryJson,
  validateRegistry,
  type RegistryIssue,
  type RegistryJson,
} from "@typedintl/core/errors";
import { registryHash } from "../contract/registry-hash.js";
import { importProjectModule, resolveProjectFile } from "../project/project-path.js";
import type { SourceProvider } from "../types.js";
import { isGoPackageName, renderGo, type GeneratedFile } from "./go/generate.js";
import { registryModel } from "./model.js";
import { renderPython } from "./python/generate.js";
import { compactRegistry } from "./ts-compact.js";

/** Output language of `typedintl gen errors`. */
export type GenErrorsLang = "ts" | "json" | "go" | "py";

export type { GeneratedFile } from "./go/generate.js";

/** Options for {@link generateErrors}. */
export interface GenErrorsOptions {
  /**
   * `ts` writes an `as const` data module wrapped in `defineErrors`; `json` the canonical
   * projection; `go` a Go package (registry file plus runtime files); `py` one stdlib-only module.
   */
  readonly lang: GenErrorsLang;
  /** Registry file: `.json`, or a module (`.ts`, `.mts`, `.js`, `.mjs`) exporting a `defineErrors` registry. */
  readonly registry: string;
  /** Public projection: strip descriptions, owners, extensions and internal codes. */
  readonly public?: boolean | undefined;
  /** Name of the generated constant (`--lang ts`). @default "apiErrors" */
  readonly name?: string | undefined;
  /**
   * Keep each code's `title` in `--lang ts` output (`false` drops it). The title is the message
   * of a code the catalog has no entry for, and the title of a problem a TypeScript server sends;
   * without it those fall back to the generic copy and the code. @default true
   */
  readonly titles?: boolean | undefined;
  /** Export to read from a module registry. @default the first export that looks like a registry */
  readonly exportName?: string | undefined;
  /** Go package name (`--lang go`). @default "apierrors" */
  readonly package?: string | undefined;
  /**
   * Output path of the main file. Required for `--lang go`: the runtime files (`problem.go`,
   * `problem_strict.go`, `problem_release.go`) are returned in `files` next to it.
   */
  readonly out?: string | undefined;
}

/** Result of {@link generateErrors}. */
export interface GenErrorsResult {
  /** Generated file content (empty when `issues` is not). */
  readonly content: string;
  /** Registry validation issues; nothing is generated when there are any. */
  readonly issues: readonly RegistryIssue[];
  /** Number of codes in the output. */
  readonly codes: number;
  /** Extra files to write, with paths next to `out` (`--lang go`: the package runtime). */
  readonly files: readonly GeneratedFile[];
}

const MODULE_RE = /\.(?:[cm]?ts|[cm]?js)$/u;
const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function looksLikeRegistry(value: unknown): boolean {
  return isRecord(value) && typeof value["name"] === "string" && isRecord(value["codes"]);
}

async function loadModuleRegistry(
  sources: SourceProvider,
  file: string,
  exportName: string | undefined,
): Promise<unknown> {
  if (sources.root === undefined) {
    throw new Error(`Cannot import "${file}" from an in-memory project; use a .json registry.`);
  }
  const resolved = await resolveProjectFile(sources, file, "Registry");
  const mod = await importProjectModule(resolved, file);
  if (!isRecord(mod)) throw new Error(`"${file}" did not load as a module.`);
  if (exportName !== undefined) {
    if (!looksLikeRegistry(mod[exportName])) {
      throw new Error(`"${file}" has no registry export named "${exportName}".`);
    }
    return mod[exportName];
  }
  const found = Object.values(mod).find((value) => looksLikeRegistry(value));
  if (found === undefined) throw new Error(`"${file}" exports no defineErrors registry.`);
  return found;
}

/**
 * Read a registry file: `.json` is parsed, a module (`.ts` via Node's type stripping, `.mts`,
 * `.js`, `.mjs`) is imported and its `exportName` export (or the first registry-like export) used.
 *
 * @param sources - Project file access; modules need a disk provider.
 * @param file - Registry path relative to the project root.
 * @param exportName - Export to read from a module registry.
 * @returns The raw registry, not yet validated.
 * @throws When the file cannot be read or exports no registry.
 */
export async function loadRegistryFile(
  sources: SourceProvider,
  file: string,
  exportName?: string,
): Promise<unknown> {
  if (file.endsWith(".json")) {
    const resolved = await resolveProjectFile(sources, file, "Registry");
    try {
      return JSON.parse(await sources.readFile(resolved));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Cannot read registry "${file}": ${reason}`, { cause: error });
    }
  }
  if (MODULE_RE.test(file)) return loadModuleRegistry(sources, file, exportName);
  throw new Error(`Unsupported registry file "${file}". Expected .json, .ts, .mts, .js or .mjs.`);
}

const LINE_TERMINATOR_RE = /[\n\r\u2028\u2029]/gu;

/** Text for a `//` comment: line terminators (which would end the comment) become spaces. */
const commentText = (value: unknown): string =>
  typeof value === "string" ? value.replaceAll(LINE_TERMINATOR_RE, " ") : "";

function typeName(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function renderTs(json: RegistryJson, options: GenErrorsOptions): string {
  const name = options.name ?? "apiErrors";
  if (!IDENTIFIER_RE.test(name)) throw new Error(`--name "${name}" is not a valid identifier.`);
  const { head, codes } = compactRegistry(json, options.titles !== false);
  // One code per line: a diff shows the code that changed, and the source stays small.
  const members = [
    ...head.map(([key, value]) => `${JSON.stringify(key)}:${value}`),
    `"codes":{\n${codes.join(",\n")}\n}`,
  ];
  return [
    `// Generated by \`typedintl gen errors\` from ${commentText(options.registry)}. Do not edit.`,
    `// Contract: ${commentText(json["name"])}@${commentText(json["version"])} sha256:${registryHash(json)}`,
    `import { defineErrors } from "@typedintl/core/errors";`,
    "",
    `export const ${name} = defineErrors({${members.join(",")}} as const);`,
    "",
    `export type ${typeName(name)} = typeof ${name};`,
    "",
  ].join("\n");
}

/**
 * Generate an error-registry projection: `--lang ts` writes a pure data module
 * (`export const apiErrors = defineErrors({...} as const)`, no switches or per-code functions) for
 * JSON-first projects; `--lang json` writes the canonical sorted projection (optionally public);
 * `--lang go` a Go package (typed params, constructors, `Registry`, plus the `problem.go` runtime
 * in `files`); `--lang py` a stdlib-only Python module (`Literal` codes, `TypedDict` params,
 * keyword-only constructors, `problem_response`).
 * The registry is validated first; nothing is generated when it has issues.
 *
 * @param sources - Project file access.
 * @param options - Language, registry path and projection options.
 * @returns The generated content and any registry issues.
 * @example
 * ```ts
 * const { content } = await generateErrors(sources, { lang: "ts", registry: "errors.registry.json" });
 * ```
 */
export async function generateErrors(
  sources: SourceProvider,
  options: GenErrorsOptions,
): Promise<GenErrorsResult> {
  const raw = await loadRegistryFile(sources, options.registry, options.exportName);
  const issues = validateRegistry(raw);
  if (issues.length > 0) return { content: "", issues, codes: 0, files: [] };
  const json = toRegistryJson(raw, { public: options.public });
  const codes = isRecord(json["codes"]) ? Object.keys(json["codes"]).length : 0;
  if (options.lang === "go") return { ...renderGoPackage(json, options), issues, codes };
  if (options.lang === "py") {
    const content = renderPython(registryModel(json), { source: options.registry });
    return { content, issues, codes, files: [] };
  }
  const content =
    options.lang === "ts" ? renderTs(json, options) : `${JSON.stringify(json, null, 2)}\n`;
  return { content, issues, codes, files: [] };
}

/** `--lang go`: the registry file plus the runtime files, placed next to `out`. */
function renderGoPackage(
  json: RegistryJson,
  options: GenErrorsOptions,
): { readonly content: string; readonly files: readonly GeneratedFile[] } {
  const { out } = options;
  if (out === undefined || out.length === 0) {
    throw new Error("--lang go writes a package (registry file plus runtime): pass --out <file>.");
  }
  const packageName = options.package ?? "apierrors";
  if (!isGoPackageName(packageName)) {
    throw new Error(`--package "${packageName}" is not a valid Go package name.`);
  }
  const go = renderGo(registryModel(json), { packageName, source: options.registry });
  const dir = out.slice(0, Math.max(out.lastIndexOf("/"), out.lastIndexOf("\\")) + 1);
  const files = go.runtime.map((file) => ({ name: `${dir}${file.name}`, content: file.content }));
  return { content: go.content, files };
}
