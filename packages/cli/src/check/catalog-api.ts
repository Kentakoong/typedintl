import path from "node:path";
import type { CheckMessageArg } from "@typedintl/core/config";
import { parseICU } from "@typedintl/core/syntax/icu";
import { loadCatalogs as loadCatalogFiles } from "../catalog/catalog.js";
import { loadCliConfig, parseCliConfig, type CliConfig } from "../project/config.js";
import { createDiskSourceProvider } from "../project/source-provider.js";
import type { SourceProvider, SyntaxKind } from "../types.js";
import { icuErrorReason } from "./checker.js";
import { icuRuns, messageArgs, runsText } from "./message-text.js";
import {
  cleanGlob,
  configFileOf,
  findWorkspacePackages,
  packageProvider,
  withoutNested,
} from "./workspace.js";

/** A package directory that leaves the root (`../other`, an absolute path). */
const isOutside = (dir: string): boolean => {
  const normal = path.posix.normalize(dir.replaceAll("\\", "/"));
  return path.isAbsolute(dir) || normal === ".." || normal.startsWith("../");
};

/** One message of one locale, as {@link loadCatalogs} returns it. */
export interface CatalogMessage {
  /** Project directory, relative to the root (POSIX; `"."` for a single project). */
  readonly project: string;
  readonly locale: string;
  /** Full dotted key (with the namespace prefix). */
  readonly key: string;
  /** The namespace that holds it (`""` without namespaces). */
  readonly namespace: string | undefined;
  /** The message template as written. */
  readonly message: string;
  /** Catalog file, relative to the root. */
  readonly file: string;
  /** 1-based line of the message. */
  readonly line: number;
  /** 1-based column of the message. */
  readonly column: number;
}

/** One project {@link loadCatalogs} read. */
export interface CatalogProject {
  /** Directory, relative to the root (`"."` for a single project). */
  readonly dir: string;
  readonly defaultLocale: string;
  /** Locales that have a catalog (or are configured). */
  readonly locales: readonly string[];
  readonly syntax: SyntaxKind;
}

/** A catalog file that could not be read. */
export interface CatalogReadError {
  /** File, relative to the root. */
  readonly file: string;
  readonly message: string;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
}

/** Result of {@link loadCatalogs}. */
export interface CatalogSet {
  readonly projects: readonly CatalogProject[];
  /**
   * Every message of every project, in project, locale (the default locale first, then the
   * others by code) and catalog order. A catalog several
   * projects read (a workspace's shared one) is listed once, for the first project.
   */
  readonly messages: readonly CatalogMessage[];
  /** Catalog files that failed to parse; their messages are missing. */
  readonly errors: readonly CatalogReadError[];
}

/** Options for {@link loadCatalogs}. */
export interface LoadCatalogsOptions {
  /** Root directory: the project, or the workspace with `workspace`. @default process.cwd() */
  readonly cwd?: string | undefined;
  /** Config file of a single project, relative to `cwd`. Default: the one `check` finds. */
  readonly config?: string | undefined;
  /** Read every workspace package that has a typedintl config (as `check --workspace`). */
  readonly workspace?: boolean | undefined;
  /** With `workspace`: only these package directories, relative to `cwd`. */
  readonly packages?: readonly string[] | undefined;
  /** Read files from here instead of the disk (in workspace mode, each package's directory of it). */
  readonly sources?: SourceProvider | undefined;
}

async function readProject(
  sources: SourceProvider,
  config: CliConfig,
  dir: string,
  out: { messages: CatalogMessage[]; errors: CatalogReadError[]; seen: Set<string> },
): Promise<CatalogProject> {
  const loaded = await loadCatalogFiles(sources, config);
  const fromRoot = (file: string): string =>
    dir === "." ? file : path.posix.normalize(`${dir}/${file}`);
  const namespaces = new Map(loaded.modules.map((module) => [module.file, module.namespace]));
  for (const error of loaded.errors) out.errors.push({ ...error, file: fromRoot(error.file) });
  const locales = [...loaded.catalogs.keys()].toSorted();
  const defaultFirst = locales.toSorted(
    (left, right) => Number(right === config.defaultLocale) - Number(left === config.defaultLocale),
  );
  for (const locale of defaultFirst) {
    const catalog = loaded.catalogs.get(locale);
    if (catalog === undefined) continue;
    for (const [key, leaf] of catalog.leaves) {
      const file = fromRoot(leaf.file);
      const id = `${file}\0${leaf.line}\0${leaf.column}\0${locale}\0${key}`;
      if (out.seen.has(id)) continue;
      out.seen.add(id);
      out.messages.push({
        project: dir,
        locale,
        key,
        namespace: namespaces.get(leaf.file),
        message: leaf.value,
        file,
        line: leaf.line,
        column: leaf.column,
      });
    }
  }
  return { dir, defaultLocale: config.defaultLocale, locales, syntax: config.syntax };
}

/**
 * Read the catalogs of a project, or of every package of a workspace, the way `typedintl check`
 * does, and flatten them to one message per key and locale. Nothing is written. Use it for copy
 * policy tests and tools; {@link readIcu} reads a message's arguments and text.
 *
 * @param options - Root, config, workspace mode.
 * @returns The projects, their messages and the catalog files that failed to parse.
 * @throws When a config is invalid.
 * @example
 * ```ts
 * const { messages } = await loadCatalogs({ cwd: "../..", workspace: true });
 * const german = messages.filter((entry) => entry.locale === "de");
 * ```
 */
export async function loadCatalogs(options: LoadCatalogsOptions = {}): Promise<CatalogSet> {
  const root = path.resolve(options.cwd ?? process.cwd());
  const sources = options.sources ?? createDiskSourceProvider(root);
  const messages: CatalogMessage[] = [];
  const errors: CatalogReadError[] = [];
  const out = { messages, errors, seen: new Set<string>() };
  const projects: CatalogProject[] = [];
  if (options.workspace !== true) {
    const config = await loadCliConfig(sources, options.config);
    projects.push(await readProject(sources, config, ".", out));
    return { projects, messages, errors };
  }
  const found = await findWorkspacePackages(sources);
  const dirs = (options.packages ?? found).map((dir) => cleanGlob(dir));
  for (const dir of dirs) {
    if (sources.allowOutsideRoot !== true && isOutside(dir)) {
      throw new Error(
        `Package "${dir}" is outside the workspace root. Pass a directory inside it, or a source provider with allowOutsideRoot if you trust it.`,
      );
    }
  }
  for (const dir of dirs) {
    /* oxlint-disable eslint/no-await-in-loop -- one package at a time, in directory order */
    const configFile = await configFileOf(sources, dir);
    if (configFile.endsWith("package.json")) continue;
    const provider = packageProvider(sources, dir);
    const config = parseCliConfig(withoutNested(await loadCliConfig(provider), dir, dirs));
    projects.push(await readProject(provider, config, dir, out));
    /* oxlint-enable eslint/no-await-in-loop */
  }
  return { projects, messages, errors };
}

/** What {@link readIcu} reads from an ICU message. */
export interface IcuReading {
  /** Every argument with its formatting, in source order (repeats included). */
  readonly args: readonly CheckMessageArg[];
  /** Argument names, each once, in first-use order. */
  readonly params: readonly string[];
  /** Tag names, each once. */
  readonly tags: readonly string[];
  /**
   * The text a reader sees, without arguments or tags: each branch of a plural or select on a
   * line of its own, lines trimmed.
   */
  readonly text: string;
}

/**
 * Parse an ICU message and read its arguments and visible text.
 *
 * @param message - ICU MessageFormat template.
 * @returns Its arguments, params, tags and text.
 * @throws SyntaxError when the message is not valid ICU.
 * @example
 * ```ts
 * readIcu("Hi {name}, {n, plural, one {# item} other {# items}}").text; // "Hi ,\nitem\nitems"
 * ```
 */
export function readIcu(message: string): IcuReading {
  let parsed: ReturnType<typeof parseICU>;
  try {
    parsed = parseICU(message);
  } catch (error) {
    throw new SyntaxError(`Invalid ICU message: ${icuErrorReason(error)}`, { cause: error });
  }
  const { parts } = parsed.ir;
  return {
    args: messageArgs(parts),
    params: parsed.params,
    tags: parsed.tags,
    text: runsText(icuRuns(parts)),
  };
}
