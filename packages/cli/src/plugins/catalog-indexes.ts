import path from "node:path";
import { isSelected, matchCatalogEntry, unheldNamespaces } from "../catalog/patterns.js";
import { catalogGlobs } from "../precompile/transform.js";
import type { CliConfig } from "../project/config.js";
import { createDiskSourceProvider } from "../project/source-provider.js";
import type { SourceProvider } from "../types.js";
import { createPathNamer } from "./namespace-chunks.js";

/** The module that exports the per-locale index loaders. */
export const CATALOGS_SPECIFIER = "virtual:typedintl/catalogs";

/** One catalog file of the app's catalog, named as the config's `catalogs` name it. */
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

/** Problems that keep the catalog indexes (or their declaration) from being generated. */
export class CatalogIndexError extends Error {
  /** One line each. */
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`[typedintl] ${problems.join("\n[typedintl] ")}`);
    this.name = "CatalogIndexError";
    this.problems = problems;
  }
}

const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : Number(left > right);

/** Namespaces in tree order: a parent before its children, siblings by code unit. */
function byNamespace(left: string, right: string): number {
  const lefts = left === "" ? [] : left.split(".");
  const rights = right === "" ? [] : right.split(".");
  for (let at = 0; at < Math.min(lefts.length, rights.length); at++) {
    const order = byCodeUnit(lefts[at] ?? "", rights[at] ?? "");
    if (order !== 0) return order;
  }
  return lefts.length - rights.length;
}

/**
 * The order modules merge in, at runtime and in the `Catalog` type, later keys winning: config
 * order (a later `catalogs` entry wins), then within an entry a namespace before its children
 * (the more specific module wins), then by path.
 */
const byMergeOrder = (left: CatalogModule, right: CatalogModule): number =>
  left.entry - right.entry ||
  byNamespace(left.namespace, right.namespace) ||
  byCodeUnit(left.rel, right.rel);

/** Characters a bundler reads as a query or a hash in a module id. */
const ID_META_RE = /[?#]/u;

/**
 * The app's catalog files: every file the config's `catalogs` list, named, without the namespaces
 * an entry's `namespaces` leave out, in merge order.
 *
 * @param scope - Config and root.
 * @param provider - Lists the files (default: a fresh disk listing of `root`).
 * @returns The catalog modules.
 * @throws {CatalogIndexError} When a file's path does not tell its namespace or holds `?`/`#`,
 *   or an entry lists a namespace none of its files holds.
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
  if (patterns !== undefined) problems.push(...unheldNamespaces(patterns, named));
  const modules = named.filter(
    (module) => patterns === undefined || isSelected(patterns[module.entry], module.namespace),
  );
  for (const module of modules) {
    if (ID_META_RE.test(module.file)) {
      problems.push(
        `${module.rel}: a catalog path with "?" or "#" cannot be imported (bundlers read them as a query or a hash). Rename it.`,
      );
    }
  }
  if (problems.length > 0) throw new CatalogIndexError(problems);
  return modules.toSorted(byMergeOrder);
}

/** The locales the indexes are built for: the config's, else those the files name. */
export function indexLocales(config: CliConfig, modules: readonly CatalogModule[]): string[] {
  if (config.locales !== undefined && config.locales.length > 0) return [...config.locales];
  return [...new Set(modules.map((module) => module.locale))].toSorted(byCodeUnit);
}

/** An absolute path as a module specifier (forward slashes, as Vite ids are). */
const specifierOf = (file: string): string => file.replaceAll("\\", "/");

/**
 * The code of `virtual:typedintl/catalogs`: each locale's index loader, for `splitNamespaces`.
 *
 * @param locales - The locales.
 * @returns JavaScript.
 */
export function catalogsModuleCode(locales: readonly string[]): string {
  const lines = locales.map(
    (locale) =>
      `  ${JSON.stringify(locale)}: () => import(${JSON.stringify(`${CATALOGS_SPECIFIER}/${locale}`)}),`,
  );
  return `export default {\n${lines.join("\n")}\n};\n`;
}

/**
 * The code of one locale's index (`virtual:typedintl/catalogs/<locale>`): a split catalog of
 * dynamic imports in merge order, so each namespace module stays its own chunk.
 *
 * @param locale - The locale.
 * @param modules - The catalog modules (other locales' are skipped).
 * @param freeze - Whether loaded modules are deep-frozen.
 * @returns JavaScript.
 */
export function localeIndexCode(
  locale: string,
  modules: readonly CatalogModule[],
  freeze: boolean,
): string {
  const pairs = modules
    .filter((module) => module.locale === locale)
    .map(
      (module) =>
        `  [${JSON.stringify(module.namespace)}, () => import(${JSON.stringify(specifierOf(module.file))})],`,
    );
  const options = freeze ? ", { freeze: true }" : "";
  return [
    'import { splitCatalogByNamespace } from "@typedintl/core/split";',
    `export default splitCatalogByNamespace(${JSON.stringify(locale)}, [`,
    ...pairs,
    `]${options});`,
    "",
  ].join("\n");
}

const TS_EXT_RE = /\.([cm]?)tsx?$/u;
const JSON_EXT_RE = /\.json$/iu;
const JS_EXT_RE = /\.[cm]?jsx?$/iu;

/** What {@link typeSpecifier} needs of `node:path` (`path.win32` in tests). */
type PathApi = Pick<typeof path, "relative" | "isAbsolute" | "sep">;

/**
 * Specifier of `file` from `dir`, relative, with the extension TypeScript resolves in every mode
 * (`.ts` → `.js`, `.mts` → `.mjs`).
 *
 * @param dir - Directory of the declaration.
 * @param file - Absolute path of the catalog file.
 * @param api - Path functions (the platform's).
 * @returns The specifier.
 * @throws {CatalogIndexError} When `file` is on another drive than `dir` (no relative path).
 */
export function typeSpecifier(dir: string, file: string, api: PathApi = path): string {
  const rel = api.relative(dir, file);
  if (api.isAbsolute(rel)) {
    throw new CatalogIndexError([
      `${file} is on another drive than the catalog declaration (${dir}): it cannot import it by a relative path. Write the declaration on the catalogs' drive.`,
    ]);
  }
  const posix = rel.split(api.sep).join("/");
  const relative = posix.startsWith("../") ? posix : `./${posix}`;
  return relative.replace(TS_EXT_RE, ".$1js");
}

/** The type of one module, as the runtime reads it. */
function moduleType(dir: string, module: CatalogModule): string {
  const specifier = JSON.stringify(typeSpecifier(dir, module.file));
  // JSON needs the attribute under `module: nodenext`; `esnext` and `preserve` accept it too.
  const attributes = JSON_EXT_RE.test(module.file) ? ', { with: { type: "json" } }' : "";
  const leaf = module.namespace.split(".").at(-1) ?? "";
  return `CatalogOf<typeof import(${specifier}${attributes}), ${JSON.stringify(leaf)}>`;
}

/** A namespace tree whose paths are disjoint: each node holds one module, or children. */
interface TypeNode {
  module: string | undefined;
  readonly children: Map<string, TypeNode>;
}

const newNode = (): TypeNode => ({ module: undefined, children: new Map() });

function renderNode(node: TypeNode, indent: string): string {
  if (node.module !== undefined) return node.module;
  const inner = `${indent}  `;
  const props = [...node.children]
    .toSorted(([left], [right]) => byCodeUnit(left, right))
    .map(([key, child]) => `${inner}readonly ${JSON.stringify(key)}: ${renderNode(child, inner)};`);
  return props.length === 0 ? "{}" : `{\n${props.join("\n")}\n${indent}}`;
}

/** Whether two modules' keys can meet: the same namespace, or one is the other's parent. */
const overlaps = (left: string, right: string): boolean =>
  left === right ||
  left === "" ||
  right === "" ||
  left.startsWith(`${right}.`) ||
  right.startsWith(`${left}.`);

/** One step of the `Catalog` fold: modules whose keys cannot meet, or one whole-locale module. */
interface Run {
  readonly modules: CatalogModule[];
  /** A whole-locale module, assigned over the root (the runtime's `Object.assign`). */
  readonly root: boolean;
}

/**
 * The modules in runs: in merge order, a module joins the current run unless its keys can meet a
 * module's already in it. Within a run the paths are disjoint, so the run is one plain nested
 * type; the runs fold with `Merge`, later keys winning, as the runtime merges the modules. The
 * usual catalog (no namespace inside another) is one run, and its type merges nothing.
 */
function runsOf(modules: readonly CatalogModule[]): Run[] {
  const runs: Run[] = [];
  for (const module of modules) {
    const root = module.namespace === "";
    const current = runs.at(-1);
    if (
      !root &&
      current !== undefined &&
      !current.root &&
      !current.modules.some((other) => overlaps(other.namespace, module.namespace))
    ) {
      current.modules.push(module);
    } else runs.push({ modules: [module], root });
  }
  return runs;
}

function renderRun(run: Run, dir: string, indent: string): string {
  const [first] = run.modules;
  if (run.root && first !== undefined) return moduleType(dir, first);
  const tree = newNode();
  for (const module of run.modules) {
    let node = tree;
    for (const segment of module.namespace.split(".")) {
      let child = node.children.get(segment);
      if (child === undefined) node.children.set(segment, (child = newNode()));
      node = child;
    }
    node.module = moduleType(dir, module);
  }
  return renderNode(tree, indent);
}

/** Options for {@link catalogDeclaration}. */
export interface DeclarationOptions {
  /** Absolute path of the declaration file (imports are relative to it). */
  readonly out: string;
  /** The locale whose files type the keys: the config's `defaultLocale`. */
  readonly sourceLocale: string;
  /** The locales of the index loaders. */
  readonly locales: readonly string[];
}

const HELPERS = [
  "  /** The catalog a module holds, as the runtime reads it: the export named like its namespace, else the default export. */",
  "  type CatalogOf<TModule, TLeaf extends string> = TLeaf extends keyof TModule",
  "    ? TModule[TLeaf]",
  "    : TModule extends { readonly default: infer TCatalog } ? TCatalog : TModule;",
  "  /** `TBase` deep-merged with `TNext`, whose keys win (a later module, as the runtime merges it). */",
  "  type Merge<TBase, TNext> = [TBase, TNext] extends [object, object]",
  "    ? {",
  "        readonly [TKey in keyof TBase | keyof TNext]: TKey extends keyof TNext",
  "          ? TKey extends keyof TBase",
  "            ? Merge<TBase[TKey], TNext[TKey]>",
  "            : TNext[TKey]",
  "          : TKey extends keyof TBase",
  "            ? TBase[TKey]",
  "            : never;",
  "      }",
  "    : TNext;",
  "  /** `TBase` with `TNext`'s keys assigned over it (a whole-locale module, merged shallowly). */",
  "  type Assign<TBase, TNext> = {",
  "    readonly [TKey in keyof TBase | keyof TNext]: TKey extends keyof TNext",
  "      ? TNext[TKey]",
  "      : TKey extends keyof TBase",
  "        ? TBase[TKey]",
  "        : never;",
  "  };",
];

/**
 * The declaration of `virtual:typedintl/catalogs`: its index loaders keyed by locale, and the
 * `Catalog` type, the source locale's modules at their namespaces (mounts included), each typed
 * as the module the runtime reads (the export named like the namespace, else the default export),
 * merged as the runtime merges them (in merge order, later keys winning). Deterministic.
 *
 * @param modules - The app's catalog modules, in merge order ({@link listCatalogModules}).
 * @param options - Output path, source locale and locales.
 * @returns The `.d.ts` text.
 * @throws {CatalogIndexError} When a catalog file is on another drive than `options.out`.
 */
export function catalogDeclaration(
  modules: readonly CatalogModule[],
  options: DeclarationOptions,
): string {
  const dir = path.dirname(options.out);
  const source = modules.filter((module) => module.locale === options.sourceLocale);
  const runs = runsOf(source);
  const parts: string[] = [];
  const names = runs.map((run, at) => {
    if (runs.length === 1) return renderRun(run, dir, "  ");
    parts.push(`  type Part${at} = ${renderRun(run, dir, "  ")};`);
    return `Part${at}`;
  });
  let catalog = names[0] ?? "{}";
  for (const [at, name] of names.entries()) {
    if (at > 0) catalog = `${runs[at]?.root === true ? "Assign" : "Merge"}<${catalog}, ${name}>`;
  }
  const notes: string[] = [];
  if (source.some((module) => JSON_EXT_RE.test(module.file))) {
    notes.push("// JSON catalogs: the app's tsconfig needs `resolveJsonModule`.");
  }
  if (source.some((module) => JS_EXT_RE.test(module.file))) {
    notes.push(
      "// JavaScript catalogs: the app's tsconfig needs `allowJs` (else they type as `any`).",
    );
  }
  const loaders = options.locales.map(
    (locale) =>
      `    readonly ${JSON.stringify(locale)}: () => Promise<{ readonly default: SplitCatalog }>;`,
  );
  return [
    "// Generated by typedintl from the `catalogs` of its config: do not edit. `typedintl gen",
    "// catalog-types` writes it (`--check` in CI); the Vite plugin keeps it current.",
    ...notes,
    'declare module "virtual:typedintl/catalogs" {',
    '  import type { SplitCatalog } from "@typedintl/core/split";',
    ...HELPERS,
    ...parts,
    `  /** The catalog of the source locale (${JSON.stringify(options.sourceLocale)}), every namespace at its path: \`lazyMessages<Catalog>()\`. */`,
    `  export type Catalog = ${catalog};`,
    "  /** Each locale's namespace index, for `splitNamespaces(catalogs)`. */",
    "  const catalogs: {",
    ...loaders,
    "  };",
    "  export default catalogs;",
    "}",
    "",
  ].join("\n");
}

/**
 * Where the declaration goes: `out` (an override), else the config's `catalogTypes`, relative to
 * the root; `undefined` when neither names one.
 *
 * @param scope - Config and root.
 * @param out - An override, relative to the root.
 * @returns The absolute path, or `undefined`.
 */
export function declarationPath(scope: CatalogScope, out?: string): string | undefined {
  const file = out ?? scope.config.catalogTypes;
  return file === undefined ? undefined : path.resolve(scope.root, file);
}

/**
 * The declaration of `virtual:typedintl/catalogs` for a project: what `typedintl gen
 * catalog-types` and the Vite plugin write.
 *
 * @param scope - Config and (real) root.
 * @param out - Absolute path of the declaration file.
 * @param provider - Lists the files (default: the disk under `root`).
 * @returns The `.d.ts` text.
 * @throws {CatalogIndexError} When the catalogs cannot be listed or imported (see
 *   {@link listCatalogModules}).
 */
export async function generateCatalogTypes(
  scope: CatalogScope,
  out: string,
  provider?: SourceProvider,
): Promise<string> {
  const modules = await listCatalogModules(scope, provider);
  return catalogDeclaration(modules, {
    out,
    sourceLocale: scope.config.defaultLocale,
    locales: indexLocales(scope.config, modules),
  });
}
