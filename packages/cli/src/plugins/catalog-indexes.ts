import path from "node:path";
import { matchCatalogFile } from "../catalog/patterns.js";
import { catalogGlobs } from "../precompile/transform.js";
import type { CliConfig } from "../project/config.js";
import { createDiskSourceProvider } from "../project/source-provider.js";
import type { SourceProvider } from "../types.js";
import { createPathNamer } from "./namespace-chunks.js";

/** The module that exports the per-locale index loaders. */
export const CATALOGS_SPECIFIER = "virtual:typedintl/catalogs";

/** Which namespaces of a config pattern the per-locale indexes load, by the pattern as written. */
export type NamespaceSelection = Readonly<Record<string, readonly string[]>>;

/** One catalog file, named as the config's `catalogs` name it. */
export interface CatalogModule {
  /** Absolute path. */
  readonly file: string;
  /** Path relative to the root, POSIX. */
  readonly rel: string;
  readonly locale: string;
  /** Dotted namespace, `""` for a module holding the whole locale. */
  readonly namespace: string;
  /** The config pattern that names it, as written; `undefined` for globs and per-locale maps. */
  readonly pattern: string | undefined;
}

interface Scope {
  readonly config: CliConfig;
  readonly root: string;
}

const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : Number(left > right);

/**
 * Every catalog file the config's `catalogs` list, named, sorted by path (as a bundler glob lists
 * them, so modules of one namespace merge in the same order). A file whose namespace its path does
 * not tell is left out and reported.
 *
 * @param scope - Config and root.
 * @param onWarning - Hears each file left out.
 * @param provider - Lists the files (default: a fresh disk listing of `root`).
 * @returns The catalog modules.
 */
export async function listCatalogModules(
  scope: Scope,
  onWarning: (message: string) => void = () => {},
  provider?: SourceProvider,
): Promise<CatalogModule[]> {
  const { config, root } = scope;
  const sources =
    provider ??
    createDiskSourceProvider(root, {
      onWarning: (message) => {
        onWarning(`[typedintl] ${message}`);
      },
    });
  const files = await sources.listFiles(catalogGlobs(config), config.exclude);
  const nameOf = createPathNamer(config);
  const patterns = config.catalogPatterns ?? [];
  const modules: CatalogModule[] = [];
  for (const rel of files.toSorted(byCodeUnit)) {
    const name = nameOf(rel);
    if (name === undefined) continue;
    if (!("namespace" in name)) {
      onWarning(
        `[typedintl] ${rel} is left out of ${CATALOGS_SPECIFIER}: its path does not tell its namespace.`,
      );
      continue;
    }
    const pattern = patterns.find(
      (compiled) => matchCatalogFile(rel, [compiled], config.locales) !== undefined,
    )?.pattern;
    modules.push({ file: path.resolve(root, rel), rel, ...name, pattern });
  }
  return modules;
}

/** Whether a module of `namespace` holds keys a reader of `listed` needs: it, its parents, its children. */
const holdsKeysOf = (namespace: string, listed: string): boolean =>
  namespace === listed ||
  namespace === "" ||
  namespace.startsWith(`${listed}.`) ||
  listed.startsWith(`${namespace}.`);

/**
 * `modules` without the namespaces `selection` leaves out: a pattern it names keeps only the
 * modules that hold keys of its listed namespaces (theirs, their parents' and their children's);
 * other patterns keep every module.
 *
 * @param modules - The catalog modules.
 * @param selection - Namespaces by config pattern.
 * @param config - The config (to check the selection's patterns).
 * @returns The modules kept, and a warning for each listed namespace no module holds.
 * @throws When the selection names a pattern the config's `catalogs` do not have.
 */
export function selectNamespaces(
  modules: readonly CatalogModule[],
  selection: NamespaceSelection | undefined,
  config: CliConfig,
): { readonly modules: CatalogModule[]; readonly warnings: string[] } {
  const entries = Object.entries(selection ?? {});
  if (entries.length === 0) return { modules: [...modules], warnings: [] };
  const known = new Set((config.catalogPatterns ?? []).map((compiled) => compiled.pattern));
  for (const [pattern] of entries) {
    if (!known.has(pattern)) {
      throw new Error(
        `[typedintl] catalogs.namespaces names ${JSON.stringify(pattern)}, which is not a pattern ` +
          `of the config's \`catalogs\`${known.size === 0 ? " (they are not patterns)" : ` (${[...known].map((it) => JSON.stringify(it)).join(", ")})`}.`,
      );
    }
  }
  const listedBy = new Map(entries);
  const kept = modules.filter((module) => {
    const listed = module.pattern === undefined ? undefined : listedBy.get(module.pattern);
    return listed === undefined || listed.some((name) => holdsKeysOf(module.namespace, name));
  });
  const warnings: string[] = [];
  for (const [pattern, listed] of entries) {
    for (const name of listed) {
      const held = modules.some(
        (module) =>
          module.pattern === pattern &&
          (module.namespace === name || module.namespace.startsWith(`${name}.`)),
      );
      if (!held) {
        warnings.push(
          `[typedintl] catalogs.namespaces: no catalog of ${JSON.stringify(pattern)} holds the namespace ${JSON.stringify(name)}.`,
        );
      }
    }
  }
  return { modules: kept, warnings };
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
 * dynamic imports, so each namespace module stays its own chunk.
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

/** A namespace tree of import specifiers: the modules at a path, and the paths below it. */
interface TypeNode {
  readonly modules: string[];
  readonly children: Map<string, TypeNode>;
}

const newNode = (): TypeNode => ({ modules: [], children: new Map() });

const TS_EXT_RE = /\.([cm]?)tsx?$/u;

/** Specifier of `file` from `dir`, relative, with the extension TypeScript resolves in every mode. */
function typeSpecifier(dir: string, file: string): string {
  const rel = path.relative(dir, file).replaceAll("\\", "/");
  const relative = rel.startsWith("../") ? rel : `./${rel}`;
  // `.ts` → `.js`, `.mts` → `.mjs`: resolves under `bundler`, `node16` and `nodenext` alike.
  return relative.replace(TS_EXT_RE, ".$1js");
}

function renderNode(node: TypeNode, indent: string): string {
  const parts = node.modules.map((specifier) => specifier);
  if (node.children.size > 0) {
    const inner = `${indent}  `;
    const props = [...node.children]
      .toSorted(([left], [right]) => byCodeUnit(left, right))
      .map(
        ([key, child]) => `${inner}readonly ${JSON.stringify(key)}: ${renderNode(child, inner)};`,
      );
    parts.push(`{\n${props.join("\n")}\n${indent}}`);
  }
  return parts.length === 0 ? "{}" : parts.join(" & ");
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

/**
 * The declaration of `virtual:typedintl/catalogs`: its index loaders keyed by locale, and the
 * `Catalog` type, assembled from the source locale's modules at their namespaces (mounts
 * included), each typed as the module the runtime reads (the export named like the namespace, else
 * the default export). Deterministic: sorted by namespace.
 *
 * @param modules - Every catalog module (not only the selected ones: the type is the catalog's).
 * @param options - Output path, source locale and locales.
 * @returns The `.d.ts` text.
 */
export function catalogDeclaration(
  modules: readonly CatalogModule[],
  options: DeclarationOptions,
): string {
  const root = newNode();
  const dir = path.dirname(options.out);
  for (const module of modules) {
    if (module.locale !== options.sourceLocale) continue;
    let node = root;
    const segments = module.namespace === "" ? [] : module.namespace.split(".");
    for (const segment of segments) {
      let child = node.children.get(segment);
      if (child === undefined) node.children.set(segment, (child = newNode()));
      node = child;
    }
    const leaf = segments.at(-1) ?? "";
    node.modules.push(
      `CatalogOf<typeof import(${JSON.stringify(typeSpecifier(dir, module.file))}), ${JSON.stringify(leaf)}>`,
    );
  }
  const loaders = options.locales.map(
    (locale) =>
      `    readonly ${JSON.stringify(locale)}: () => Promise<{ readonly default: SplitCatalog }>;`,
  );
  return [
    "// Generated by typedintl from the `catalogs` of its config: do not edit. Regenerate with",
    "// `typedintl gen catalog-types`, or let the Vite plugin's `catalogs.types` option keep it current.",
    'declare module "virtual:typedintl/catalogs" {',
    '  import type { SplitCatalog } from "@typedintl/core/split";',
    "  /** The catalog a module holds, as the runtime reads it: the export named like its namespace, else the default export. */",
    "  type CatalogOf<TModule, TLeaf extends string> = TLeaf extends keyof TModule",
    "    ? TModule[TLeaf]",
    "    : TModule extends { readonly default: infer TCatalog } ? TCatalog : TModule;",
    `  /** The catalog of the source locale (${JSON.stringify(options.sourceLocale)}), every namespace at its path: \`lazyMessages<Catalog>()\`. */`,
    `  export type Catalog = ${renderNode(root, "  ")};`,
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
 * The declaration of `virtual:typedintl/catalogs` for a project: what `typedintl gen
 * catalog-types` and the Vite plugin's `catalogs.types` option write.
 *
 * @param scope - Config and (real) root.
 * @param out - Absolute path of the declaration file.
 * @param onWarning - Hears each catalog file left out.
 * @param provider - Lists the files (default: the disk under `root`).
 * @returns The `.d.ts` text.
 */
export async function generateCatalogTypes(
  scope: Scope,
  out: string,
  onWarning?: (message: string) => void,
  provider?: SourceProvider,
): Promise<string> {
  const modules = await listCatalogModules(scope, onWarning, provider);
  return catalogDeclaration(modules, {
    out,
    sourceLocale: scope.config.defaultLocale,
    locales: indexLocales(scope.config, modules),
  });
}
