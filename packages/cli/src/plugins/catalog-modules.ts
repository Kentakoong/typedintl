import path from "node:path";
import { inferLocaleAndNamespace } from "../catalog/catalog.js";
import { compareMergeOrder, matchCatalogEntry, matchCatalogFile } from "../catalog/patterns.js";
import type { BuildSetup } from "../precompile/setup.js";
import { catalogGlobs, cleanModuleId, isCatalogModule } from "../precompile/transform.js";
import type { CliConfig } from "../project/config.js";
import {
  compileGlobs,
  createDiskSourceProvider,
  matchesAnyGlob,
  realPathOf,
} from "../project/source-provider.js";
import type { SourceProvider } from "../types.js";

/** One catalog file of a project, named as the config's `catalogs` name it. */
export interface CatalogModule {
  /** Absolute path. */
  readonly file: string;
  /** Path relative to the root, POSIX. */
  readonly rel: string;
  readonly locale: string;
  /** Dotted namespace, `""` for a module holding the whole locale. */
  readonly namespace: string;
  /** Position of its `catalogs` entry in the config (0 for globs and per-locale maps). */
  readonly entry: number;
}

/** Config and real root of a project. */
export interface CatalogScope {
  readonly config: CliConfig;
  readonly root: string;
}

/** Problems that keep a project's catalog files from being listed. */
export class CatalogListError extends Error {
  /** One line each. */
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`[typedintl] ${problems.join("\n[typedintl] ")}`);
    this.name = "CatalogListError";
    this.problems = problems;
  }
}

type Setup = Pick<BuildSetup, "config" | "root" | "workspaceRoot">;

/** {@link compareMergeOrder} of two catalog modules. */
const byMergeOrder = (left: CatalogModule, right: CatalogModule): number =>
  compareMergeOrder({ ...left, path: left.rel }, { ...right, path: right.rel });

/** Characters a bundler reads as a query or a hash in a module id. */
const ID_META_RE = /[?#]/u;

/**
 * A project's catalog files: every file the config's `catalogs` list, named, in merge order.
 *
 * @param scope - Config and root.
 * @param provider - Lists the files (default: a fresh disk listing of `root`).
 * @returns The catalog modules.
 * @throws {CatalogListError} When a file's path does not tell its namespace or holds `?`/`#`.
 */
export async function listCatalogModules(
  scope: CatalogScope,
  provider?: SourceProvider,
): Promise<CatalogModule[]> {
  const { config, root } = scope;
  const problems: string[] = [];
  // Skipped symlinks are the build setup's warnings already.
  const sources = provider ?? createDiskSourceProvider(root);
  const files = await sources.listFiles(catalogGlobs(config), config.exclude);
  const patterns = config.catalogPatterns;
  const nameOf = createPathNamer(config);
  const named: CatalogModule[] = [];
  for (const rel of files) {
    const file = path.resolve(root, rel);
    if (patterns !== undefined) {
      const match = matchCatalogEntry(rel, patterns, config.locales);
      if (match !== undefined) named.push({ file, rel, ...match });
      continue;
    }
    const name = nameOf(rel);
    if (name === undefined) continue;
    if ("namespace" in name) named.push({ file, rel, ...name, entry: 0 });
    else problems.push(`${rel}: its path does not tell its namespace (glob ${name.glob}).`);
  }
  for (const module of named) {
    if (ID_META_RE.test(module.file)) {
      problems.push(
        `${module.rel}: a catalog path with "?" or "#" cannot be imported (bundlers read them as a query or a hash). Rename it.`,
      );
    }
  }
  if (problems.length > 0) throw new CatalogListError(problems);
  return named.toSorted(byMergeOrder);
}

/** A catalog module's locale and dotted namespace. */
export interface CatalogName {
  readonly locale: string;
  readonly namespace: string;
}

/** A catalog module whose namespace its path does not tell: the locale, and the glob it matched. */
export interface UnnamedCatalog {
  readonly locale: string;
  readonly glob: string;
}

const GLOB_META_RE = /[*?{[]/u;
const EXTENSION_RE = /\.[^./]+$/u;

/**
 * The namespace of `file` under a per-locale `catalogs` glob, as the runtime's default pattern
 * (`{locale}/{namespace}.*`) reads it: the path after the locale's folder. A glob without a
 * wildcard names one whole-locale file (`""`). `undefined` when the path does not tell.
 */
function namespaceUnder(file: string, locale: string, glob: string): string | undefined {
  // One named file is the whole locale, whatever folder it is in (`locales/en/messages.json`).
  if (!GLOB_META_RE.test(glob)) return "";
  const segments = file.split("/");
  const at = segments.lastIndexOf(locale, segments.length - 2);
  if (at === -1) return undefined;
  return segments
    .slice(at + 1)
    .join(".")
    .replace(EXTENSION_RE, "");
}

/**
 * A function that names the catalog modules of a setup: the locale and dotted namespace of a
 * module id, as the config's `catalogs` name them (its globs are compiled once). `undefined` for
 * any other module; an {@link UnnamedCatalog} for a catalog whose namespace the path does not tell.
 *
 * @param setup - Config, root and workspace root.
 * @returns The naming function.
 */
export function createCatalogNamer(
  setup: Setup,
): (id: string) => CatalogName | UnnamedCatalog | undefined {
  const nameOf = createPathNamer(setup.config);
  return (id) => {
    if (!isCatalogModule(id, setup.config, setup.root, setup.workspaceRoot)) return undefined;
    const real = realPathOf(cleanModuleId(id));
    return nameOf(path.relative(setup.root, real).replaceAll("\\", "/"));
  };
}

/**
 * A function that names a catalog file by its root-relative POSIX path, as the config's
 * `catalogs` name it, without checking that the file is a catalog (see {@link createCatalogNamer}).
 *
 * @param config - The loaded config.
 * @returns The naming function.
 */
export function createPathNamer(
  config: Setup["config"],
): (file: string) => CatalogName | UnnamedCatalog | undefined {
  const { catalogs, catalogPatterns, locales } = config;
  const perLocale = Array.isArray(catalogs)
    ? []
    : Object.entries(catalogs).flatMap(([locale, value]) =>
        (Array.isArray(value) ? value : [value]).map((glob) => ({
          locale,
          glob,
          matchers: compileGlobs([glob]),
        })),
      );
  const nameOf = (file: string): CatalogName | UnnamedCatalog | undefined => {
    if (Array.isArray(catalogs)) {
      if (catalogPatterns !== undefined) return matchCatalogFile(file, catalogPatterns, locales);
      const found = inferLocaleAndNamespace(file, catalogs, locales);
      return locales === undefined || locales.includes(found.locale) ? found : undefined;
    }
    for (const { locale, glob, matchers } of perLocale) {
      if (!matchesAnyGlob(file, matchers)) continue;
      const namespace = namespaceUnder(file, locale, glob);
      return namespace === undefined ? { locale, glob } : { locale, namespace };
    }
    return undefined;
  };
  return nameOf;
}

