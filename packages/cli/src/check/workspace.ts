import { realpath } from "node:fs/promises";
import path from "node:path";
import { isObj } from "@typedintl/shared";
import {
  DEFAULT_CONFIG_PATHS,
  loadCliConfig,
  parseCliConfig,
  type CliConfig,
  type CliConfigInput,
} from "../project/config.js";
import { createDiskSourceProvider, normalizePosixPath } from "../project/source-provider.js";
import { stripHashComment, trimEndOf } from "../terminal-text.js";
import type { CheckResult, Diagnostic, SourceProvider } from "../types.js";
import { checkProjectCached, type CheckCache, type CheckOptions } from "./checker.js";
import { createScanPool } from "./scan-worker.js";

const WORKSPACE_FILES = ["pnpm-workspace.yaml", "pnpm-workspace.yml"] as const;
const PACKAGES_KEY_RE = /^packages\s*:\s*(.*)$/u;
// An item may be indented or not (`packages:\n- apps/*` is a valid YAML block list).
const LIST_ITEM_RE = /^\s*-\s*(.*)$/u;
const TOP_LEVEL_RE = /^\S/u;
const QUOTES_RE = /^(["'])(.*)\1$/u;

/** One package's share of a {@link WorkspaceCheckResult}. */
export interface WorkspacePackageResult {
  /** Package directory, relative to the workspace root (POSIX separators). */
  readonly dir: string;
  /** Config file the package was checked with, relative to the workspace root. */
  readonly configFile: string;
  /** `false` when the package has errors (or warnings, with `failOnWarnings`). */
  readonly passed: boolean;
  /** The package's `error` diagnostics. */
  readonly errors: number;
  /** The package's `warning` diagnostics. */
  readonly warnings: number;
  /** The package's `info` diagnostics. */
  readonly infos: number;
  /** What the package's check scanned. */
  readonly stats: CheckResult["stats"];
}

/**
 * Result of {@link checkWorkspace}: every package's findings in one {@link CheckResult}, with file
 * paths relative to the workspace root, plus a summary per package.
 */
export interface WorkspaceCheckResult extends CheckResult {
  /** Checked packages, in directory order. */
  readonly packages: readonly WorkspacePackageResult[];
}

/** Options for {@link checkWorkspace}. */
export interface WorkspaceCheckOptions extends Omit<CheckOptions, "pool"> {
  /** Package directories to check, relative to the root. @default every workspace package with a config */
  readonly packages?: readonly string[] | undefined;
  /** Adjusts each package's loaded config before its check (the CLI's flag overrides). */
  readonly configure?: ((config: CliConfig, dir: string) => CliConfigInput) | undefined;
  /**
   * Source provider of one package. Defaults to a disk provider at that directory (the same as
   * `typedintl check --cwd <dir>`), or for in-memory sources a view of that directory.
   */
  readonly providerFor?: ((dir: string) => SourceProvider) | undefined;
}

/** `value` without surrounding quotes and a trailing comment. */
const unquote = (value: string): string => stripHashComment(value).trim().replace(QUOTES_RE, "$2");

/**
 * The `packages` globs of a `pnpm-workspace.yaml`: a block list (`- "apps/*"`) or a flow list
 * (`["apps/*"]`). Only that key is read, so the file needs no YAML parser.
 */
export function parseWorkspaceYaml(text: string): string[] {
  const lines = text.split(/\r?\n/u);
  const start = lines.findIndex((line) => PACKAGES_KEY_RE.test(line));
  if (start === -1) return [];
  const match = PACKAGES_KEY_RE.exec(lines[start] ?? "")?.[1];
  const inline = match === undefined ? undefined : match.trim();
  if (inline?.startsWith("[") === true) return flowList(inline, lines.slice(start + 1));
  const globs: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (TOP_LEVEL_RE.test(line) && !line.startsWith("#") && !line.startsWith("-")) break;
    const item = unquote(LIST_ITEM_RE.exec(line)?.[1] ?? "");
    if (item.length > 0) globs.push(item);
  }
  return globs;
}

/** YAML doubles single quotes and uses backslash escapes inside double quotes. */
function quotedGlob(flow: string, start: number, quote: string): { value: string; end: number } {
  let value = "";
  for (let end = start + 1; end < flow.length; end++) {
    const char = flow[end];
    if (quote === '"' && char === "\\") value += flow[++end];
    else if (char === "'" && quote === "'" && flow[end + 1] === "'") {
      value += char;
      end++;
    } else if (char === quote) return { value, end };
    else value += char;
  }
  throw new Error("[typedintl] Unterminated quoted workspace glob");
}

/** A YAML flow list (`["apps/*", "packages/*"]`) that starts at `first` and may span `rest`. */
function flowList(first: string, rest: readonly string[]): string[] {
  const globs: string[] = [];
  const flow = [first.slice(1), ...rest].join("\n");
  let item = "";
  for (let index = 0; index < flow.length; index++) {
    const char = flow[index];
    if (char === '"' || char === "'") {
      const quoted = quotedGlob(flow, index, char);
      item += quoted.value;
      index = quoted.end;
    } else if (char === "#" && /\s/u.test(flow[index - 1] ?? " ")) {
      const newline = flow.indexOf("\n", index);
      if (newline === -1) break;
      index = newline;
    } else if (char === "," || char === "]") {
      if (item.trim()) globs.push(item.trim());
      if (char === "]") return globs;
      item = "";
    } else item += char;
  }
  throw new Error("[typedintl] Unterminated packages list in pnpm-workspace.yaml");
}

/** `workspaces` of a root `package.json`: an array, or `{ packages: [...] }` (Yarn). */
function packageJsonWorkspaces(text: string): string[] {
  const parsed: unknown = JSON.parse(text);
  const field: unknown = isObj(parsed) ? parsed["workspaces"] : undefined;
  const list: unknown = isObj(field) ? field["packages"] : field;
  return Array.isArray(list) ? list.filter((glob) => typeof glob === "string") : [];
}

/** `glob` as the matcher reads it, without trailing slashes. */
const cleanGlob = (glob: string): string => trimEndOf(normalizePosixPath(glob), "/");

/** Workspace globs from `pnpm-workspace.yaml`, else the root `package.json` `workspaces`. */
async function workspaceGlobs(sources: SourceProvider): Promise<string[]> {
  const found = await sources.listFiles([...WORKSPACE_FILES, "package.json"]);
  const yaml = WORKSPACE_FILES.find((file) => found.includes(file));
  if (yaml !== undefined) return parseWorkspaceYaml(await sources.readFile(yaml));
  return found.includes("package.json")
    ? packageJsonWorkspaces(await sources.readFile("package.json"))
    : [];
}

const configPaths = (dir: string): string[] =>
  DEFAULT_CONFIG_PATHS.map((file) => (dir === "." ? file : `${dir}/${file}`));

/**
 * Workspace packages that have a typedintl config: the directories the workspace globs match that
 * hold a `package.json` and one of the config files `loadCliConfig` looks for. The root itself is
 * not a package here, even with a config.
 *
 * Packages outside the workspace root (`packages: ["../outside/*"]`, or a symlink to elsewhere)
 * are left out, unless the provider allows paths outside the root (`--allow-outside-root`).
 *
 * @param sources - Provider rooted at the workspace root.
 * @returns Package directories relative to the root, sorted.
 */
export async function findWorkspacePackages(sources: SourceProvider): Promise<string[]> {
  const globs = await workspaceGlobs(sources);
  const include = globs.filter((glob) => !glob.startsWith("!")).map((glob) => cleanGlob(glob));
  const exclude = globs
    .filter((glob) => glob.startsWith("!"))
    .map((glob) => cleanGlob(glob.slice(1)));
  if (include.length === 0) return [];
  const manifests = await sources.listFiles(
    include.map((glob) => `${glob}/package.json`),
    ["**/node_modules/**", ...exclude.flatMap((glob) => [`${glob}/package.json`, `${glob}/**`])],
  );
  const dirs = await insideRoot(
    sources,
    [...new Set(manifests.map((file) => path.posix.dirname(file)))].filter((dir) => dir !== "."),
  );
  const configs = new Set(await sources.listFiles(dirs.flatMap((dir) => configPaths(dir))));
  return dirs.filter((dir) => configPaths(dir).some((file) => configs.has(file))).toSorted();
}

const isInsideDir = (parent: string, child: string): boolean => {
  const relative = path.relative(parent, child);
  return !(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative));
};

/** The package directories whose real path is inside the workspace root's real path. */
async function insideRoot(sources: SourceProvider, dirs: readonly string[]): Promise<string[]> {
  const { root } = sources;
  if (sources.allowOutsideRoot === true) return [...dirs];
  const lexical = dirs.filter((dir) => dir !== ".." && !dir.startsWith("../"));
  if (root === undefined) return lexical;
  const realRoot = await realpath(root).catch(() => path.resolve(root));
  const inside = await Promise.all(
    lexical.map(async (dir) => {
      const real = await realpath(path.join(root, dir)).catch(() => undefined);
      return real !== undefined && isInsideDir(realRoot, real);
    }),
  );
  return lexical.filter((_, index) => inside[index] === true);
}

/** In-memory sources seen from `dir`: paths relative to it, nothing outside it. */
function memoryView(sources: SourceProvider, dir: string): SourceProvider {
  const inside = (file: string): string => path.posix.join(dir, file);
  const prefix = `${dir}/`;
  const scope = (glob: string): string =>
    glob.startsWith("!") ? `!${inside(glob.slice(1))}` : inside(normalizePosixPath(glob));
  return {
    kind: sources.kind,
    listFiles: async (patterns, ignore) =>
      (
        await sources.listFiles(
          patterns.map((glob) => scope(glob)),
          ignore?.map((glob) => scope(glob)),
        )
      )
        .filter((file) => file.startsWith(prefix))
        .map((file) => file.slice(prefix.length)),
    readFile: (file) => sources.readFile(inside(file)),
    writeFile: (file, content) => sources.writeFile(inside(file), content),
  };
}

/** `file` of a package, relative to the workspace root. */
const fromRoot = (dir: string, file: string): string => path.posix.normalize(`${dir}/${file}`);

/** The package's findings with workspace-relative paths; findings without a file name its config. */
function rebase(dir: string, configFile: string, diagnostics: readonly Diagnostic[]): Diagnostic[] {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    file: diagnostic.file === undefined ? configFile : fromRoot(dir, diagnostic.file),
  }));
}

/** First config file present in `dir`, relative to the workspace root. */
async function configFileOf(sources: SourceProvider, dir: string): Promise<string> {
  const found = await sources.listFiles(configPaths(dir));
  return configPaths(dir).find((file) => found.includes(file)) ?? `${dir}/package.json`;
}

/** One package's rebased findings and the catalog files it loaded (workspace-relative). */
interface PackageFindings {
  readonly diagnostics: readonly Diagnostic[];
  readonly catalogFiles: ReadonlySet<string>;
}

const positionKey = (diagnostic: Diagnostic): string =>
  `${diagnostic.file ?? ""}:${diagnostic.line ?? ""}:${diagnostic.column ?? ""}`;

/**
 * Identity of a finding across packages. A finding at a line in a file (a catalog shared by several
 * packages) is the same finding whichever package reports it, even under another mount prefix;
 * one without a line also needs the same message.
 */
const findingKey = (diagnostic: Diagnostic): string =>
  [
    diagnostic.rule,
    positionKey(diagnostic),
    diagnostic.locale ?? "",
    diagnostic.line === undefined ? diagnostic.message : "",
  ].join("\u0000");

/**
 * The packages' findings as one list: a shared catalog's findings once, and its keys unused only
 * when no other package that loads the catalog uses them.
 */
function mergeFindings(findings: readonly PackageFindings[]): Diagnostic[] {
  const unusedAt = findings.map(
    (pkg) =>
      new Set(
        pkg.diagnostics
          .filter((item) => item.rule === "unused-key")
          .map((item) => positionKey(item)),
      ),
  );
  const usedElsewhere = (index: number, diagnostic: Diagnostic): boolean =>
    findings.some(
      (other, otherIndex) =>
        otherIndex !== index &&
        diagnostic.file !== undefined &&
        other.catalogFiles.has(diagnostic.file) &&
        unusedAt[otherIndex]?.has(positionKey(diagnostic)) !== true,
    );
  const seen = new Set<string>();
  const out: Diagnostic[] = [];
  for (const [index, pkg] of findings.entries()) {
    for (const diagnostic of pkg.diagnostics) {
      if (diagnostic.rule === "unused-key" && usedElsewhere(index, diagnostic)) continue;
      const key = findingKey(diagnostic);
      if (seen.has(key)) continue;
      seen.add(key);
      // One push per diagnostic: spreading them as arguments overflows past ~125k.
      out.push(diagnostic);
    }
  }
  return out;
}

/** Every package's results folded into one {@link CheckResult}. */
function combine(
  diagnostics: Diagnostic[],
  packages: readonly WorkspacePackageResult[],
): WorkspaceCheckResult {
  const sum = (pick: (result: WorkspacePackageResult) => number): number =>
    packages.reduce((total, result) => total + pick(result), 0);
  const count = (severity: Diagnostic["severity"]): number =>
    diagnostics.reduce((total, item) => total + (item.severity === severity ? 1 : 0), 0);
  return {
    diagnostics,
    errors: count("error"),
    warnings: count("warning"),
    infos: count("info"),
    passed: packages.every((result) => result.passed),
    stats: {
      filesScanned: sum((result) => result.stats.filesScanned),
      locales: [...new Set(packages.flatMap((result) => result.stats.locales))].toSorted(),
      totalKeys: sum((result) => result.stats.totalKeys),
      usedKeys: sum((result) => result.stats.usedKeys),
    },
    packages,
  };
}

/**
 * Check every package of a monorepo and report one result (`typedintl check --workspace`). Each
 * package is checked with its own config exactly as `typedintl check --cwd <dir>` would, one after
 * another, scanning source files on one shared worker pool.
 *
 * @param sources - Provider rooted at the workspace root.
 * @param options - Packages to check, per-package config overrides and check options.
 * @returns The combined result, file paths relative to the workspace root, plus a summary per package.
 * @throws When a package's config is invalid (the message names the package).
 * @example
 * ```ts
 * const result = await checkWorkspace(createDiskSourceProvider("."));
 * for (const pkg of result.packages) console.log(pkg.dir, pkg.errors);
 * ```
 */
export async function checkWorkspace(
  sources: SourceProvider,
  options: WorkspaceCheckOptions = {},
): Promise<WorkspaceCheckResult> {
  const dirs = (options.packages ?? (await findWorkspacePackages(sources))).map((dir) =>
    cleanGlob(dir),
  );
  const root = sources.root;
  const providerFor =
    options.providerFor ??
    ((dir: string): SourceProvider =>
      root === undefined
        ? memoryView(sources, dir)
        : createDiskSourceProvider(path.join(root, dir), {
            allowOutsideRoot: sources.allowOutsideRoot,
          }));
  const pool = createScanPool();
  // Packages that mount one shared catalog parse it, and its messages, once per run.
  const cache: CheckCache = {
    catalogs: {
      keyOf: (provider, file) =>
        provider.root === undefined ? undefined : path.resolve(provider.root, file),
      entries: new Map(),
    },
    icu: new Map(),
  };
  const packages: WorkspacePackageResult[] = [];
  const findings: PackageFindings[] = [];
  try {
    for (const dir of dirs) {
      const provider = providerFor(dir);
      /* oxlint-disable eslint/no-await-in-loop -- one package at a time bounds peak memory */
      const [loaded, configFile] = await Promise.all([
        loadCliConfig(provider).catch((error: unknown) => {
          throw new Error(`${dir}: ${error instanceof Error ? error.message : String(error)}`, {
            cause: error,
          });
        }),
        configFileOf(sources, dir),
      ]);
      const config = withoutNested(options.configure?.(loaded, dir) ?? loaded, dir, dirs);
      const { result, catalogFiles } = await checkProjectCached(
        provider,
        config,
        { ...options, pool },
        cache,
      );
      /* oxlint-enable eslint/no-await-in-loop */
      findings.push({
        diagnostics: rebase(dir, configFile, result.diagnostics),
        catalogFiles: new Set([...catalogFiles].map((file) => fromRoot(dir, file))),
      });
      const { passed, errors, warnings, infos, stats } = result;
      packages.push({ dir, configFile, passed, errors, warnings, infos, stats });
    }
  } finally {
    await pool.close();
  }
  return combine(mergeFindings(findings), packages);
}

/**
 * `config` with the packages nested in `dir` excluded: each is checked on its own, so the outer
 * package does not scan (and report) its files again.
 */
function withoutNested(
  config: CliConfigInput,
  dir: string,
  dirs: readonly string[],
): CliConfigInput {
  const prefix = dir === "." ? "" : `${dir}/`;
  const nested = dirs
    .filter((other) => other !== dir && other.startsWith(prefix))
    .map((other) => `${other.slice(prefix.length)}/**`);
  if (nested.length === 0) return config;
  return { ...config, exclude: [...(config.exclude ?? parseCliConfig({}).exclude), ...nested] };
}
