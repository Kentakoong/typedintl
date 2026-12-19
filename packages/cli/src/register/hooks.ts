import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DEFINE_QUERY,
  NAMESPACE_QUERY_RE,
  type NamespaceFiles,
  NamespaceIndex,
  USE_QUERY,
  bundledCode,
  defineCode,
  fileKey,
  startCode,
} from "../plugins/namespace-index.js";
import { loadBuildSetup } from "../precompile/setup.js";

/**
 * Node's module hooks behind `@typedintl/cli/register`: an import of a namespace module (a
 * default-locale catalog module that default-exports `defineMessages(...)`) from a module that is
 * not a catalog resolves to `<file>?typedintl-ns`, built here: it marks the namespace as used and
 * imports `<file>?typedintl-def`, the namespace's definition with a loader per locale. The catalog
 * files themselves load as they are. Nothing is written.
 */

interface ResolveContext {
  readonly parentURL?: string | undefined;
}

interface ResolveResult {
  readonly url: string;
  readonly format?: string | null | undefined;
  readonly shortCircuit?: boolean | undefined;
}

interface LoadResult {
  readonly format?: string | null | undefined;
  readonly source?: string | ArrayBuffer | Uint8Array | undefined;
  readonly shortCircuit?: boolean | undefined;
}

/** The synchronous hooks of `module.registerHooks()`. */
export interface NamespaceHooks {
  readonly resolve: (
    specifier: string,
    context: ResolveContext,
    nextResolve: (specifier: string, context?: ResolveContext) => ResolveResult,
  ) => ResolveResult;
  readonly load: (
    url: string,
    context: object,
    nextLoad: (url: string, context?: object) => LoadResult,
  ) => LoadResult;
}

const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;

/** The file of a `file:` URL without a query, or `undefined`. */
const plainFile = (url: string | undefined): string | undefined =>
  url?.startsWith("file:") === true && !url.includes("?") ? fileURLToPath(url) : undefined;

const urlOf = (file: string): string => pathToFileURL(file).href;

/**
 * The hooks for the project at `root`: its config is loaded and its catalogs (and those of the
 * workspace's other projects) listed now, so the hooks themselves never wait.
 *
 * @param root - The folder holding `typedintl.config.ts`.
 * @returns The hooks.
 * @throws When the config does not load or the app's catalogs do not list.
 */
export async function createNamespaceHooks(root: string): Promise<NamespaceHooks> {
  const setup = await loadBuildSetup({ precompile: false }, root);
  const index = new NamespaceIndex({ ready: () => Promise.resolve(setup) });
  const indexed = await index.load();
  for (const problem of indexed.problems) console.warn(problem);
  const defaults = [...indexed.byFile.values()].filter(
    ({ module, defaultLocale }) => module.locale === defaultLocale,
  );
  const namespaces = new Map<string, NamespaceFiles>();
  const read = await Promise.all(defaults.map(({ module }) => index.isNamespace(module.file)));
  const bundled = new Set<NamespaceFiles>();
  for (const [at, { module, id }] of defaults.entries()) {
    const files = indexed.byId.get(id);
    if (read[at] !== true || files === undefined) continue;
    namespaces.set(module.file, files);
    // oxlint-disable-next-line no-await-in-loop -- Read already, above.
    if (await index.isBundled(module.file)) bundled.add(files);
  }
  const definition = (files: NamespaceFiles): string =>
    bundled.has(files) ? bundledCode(files, { specifierOf: urlOf }) : defineCode(files, urlOf);

  return {
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      const file = plainFile(resolved.url);
      const importer = plainFile(context.parentURL);
      if (file === undefined || importer === undefined || !namespaces.has(fileKey(file)))
        return resolved;
      // A catalog (a type import of the default locale) or a dependency imports the file as is.
      if (indexed.byFile.has(fileKey(importer)) || NODE_MODULES_RE.test(importer)) return resolved;
      return { url: `${resolved.url}${USE_QUERY}`, format: "module", shortCircuit: true };
    },

    load(url, context, nextLoad) {
      if (!NAMESPACE_QUERY_RE.test(url)) return nextLoad(url, context);
      const parsed = new URL(url);
      const file = fileURLToPath(parsed);
      const files = namespaces.get(fileKey(file));
      if (files === undefined) return nextLoad(url, context);
      const source =
        parsed.search === USE_QUERY
          ? startCode(`./${path.basename(file)}${DEFINE_QUERY}`)
          : definition(files);
      return { format: "module", source, shortCircuit: true };
    },
  };
}
