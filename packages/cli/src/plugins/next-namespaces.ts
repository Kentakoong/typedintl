import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { MagicString } from "magic-string";
import { parseSync } from "oxc-parser";
import type { BuildSetup } from "../precompile/setup.js";
import { isCatalogModule } from "../precompile/transform.js";
import {
  DEFINE_QUERY,
  USE_QUERY,
  type NamespaceIndex,
  defineCode,
  fileKey,
  namespaceRevision,
  startCode,
} from "./namespace-index.js";

/**
 * Namespaces for webpack and Turbopack, which have no hook that sees both an import and the file
 * it resolves to: the `"importer"` loader appends `?typedintl-ns` to each import of a namespace
 * module in the app's code (resolved with the bundler's own resolver), and the `"namespace"` loader
 * builds the two modules those queries name. The catalog file itself, imported without a query by
 * the definition, is the words, precompiled as before.
 */

/** webpack's `this.getResolve()` result, in its callback form (Turbopack implements the same). */
export type ImportResolver = (
  context: string,
  request: string,
  callback: (error: Error | null | undefined, result?: string | false) => void,
) => void;

const QUERY_RE = /[?#]/u;
/** A query or a hash in a specifier: a leading `#` names a package import (`#locales/checkout`). */
const SPECIFIER_QUERY_RE = /\?|(?<!^)#/u;
const CODE_EXT_RE = /\.[cm]?[jt]sx?$/u;
const MODULE_EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"];

/** The last segment of a specifier, without a code extension: what {@link NamespaceIndex.specifierNames} lists. */
const lastSegment = (specifier: string): string =>
  (specifier.split("/").at(-1) ?? "").replace(CODE_EXT_RE, "");

/** Resolves a relative specifier without a bundler (a loader context with no `getResolve`). */
function resolveRelative(dir: string, specifier: string): string | undefined {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return undefined;
  const base = path.resolve(dir, specifier);
  return [
    base,
    ...MODULE_EXTENSIONS.map((ext) => `${base}${ext}`),
    ...MODULE_EXTENSIONS.map((ext) => path.join(base, `index${ext}`)),
  ].find((candidate) => CODE_EXT_RE.test(candidate) && existsSync(candidate));
}

const stringOr = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

function resolveWith(
  resolver: ImportResolver | undefined,
  dir: string,
  specifier: string,
): Promise<string | undefined> {
  if (resolver === undefined) return Promise.resolve(resolveRelative(dir, specifier));
  return new Promise((resolve) => {
    resolver(dir, specifier, (error, result) => {
      // Turbopack reports success with `undefined`, webpack with `null`.
      resolve(error === null || error === undefined ? stringOr(result) : undefined);
    });
  });
}

/** A string literal naming a module: its span in the source, quotes included. */
interface Request {
  readonly start: number;
  readonly end: number;
}

/** The module requests of `source` (imports, re-exports, `import()` of a string literal). */
function requestsOf(file: string, source: string): Request[] {
  const { module } = parseSync(path.basename(file), source);
  const requests: Request[] = [];
  for (const entry of module.staticImports) {
    // `import type` is erased: nothing to resolve.
    if (entry.entries.length > 0 && entry.entries.every((one) => one.isType)) continue;
    requests.push(entry.moduleRequest);
  }
  for (const entry of module.staticExports) {
    for (const one of entry.entries)
      if (one.moduleRequest !== null) requests.push(one.moduleRequest);
  }
  for (const entry of module.dynamicImports) {
    const quote = source[entry.moduleRequest.start];
    const last = source[entry.moduleRequest.end - 1];
    if ((quote === '"' || quote === "'") && last === quote) requests.push(entry.moduleRequest);
  }
  return requests;
}

/** The last stat seen of each namespace module, per index (by {@link fileKey}). */
const stats = new WeakMap<NamespaceIndex, Map<string, string>>();

/** What changes when a file is written: its times and size. Empty for a file that is gone. */
function statOf(file: string): string {
  const stat = statSync(file, { throwIfNoEntry: false });
  return stat === undefined ? "" : `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
}

/**
 * Forget what the index read of `file` when it changed since an importer last asked (or when no
 * importer asked yet): a loader has no watcher, and a module that imports a catalog is built
 * again when it changes. A stat per import, not a read of the file.
 */
function refresh(index: NamespaceIndex, file: string): void {
  let seen = stats.get(index);
  if (seen === undefined) stats.set(index, (seen = new Map<string, string>()));
  const key = fileKey(file);
  const stat = statOf(file);
  if (seen.get(key) === stat) return;
  seen.set(key, stat);
  index.changed(file);
}

/** What {@link rewriteNamespaceImports} needs. */
export interface RewriteOptions {
  readonly index: NamespaceIndex;
  readonly setup: Pick<BuildSetup, "config" | "root" | "workspaceRoot">;
  /** The importing module (absolute). */
  readonly file: string;
  readonly source: string;
  /** The bundler's resolver; without one only relative specifiers resolve. */
  readonly resolver: ImportResolver | undefined;
  /** Rebuilds the importer when a catalog file it imports changes. */
  readonly addDependency: (file: string) => void;
}

/**
 * Appends `?typedintl-ns` to each import of a namespace module (a default-locale catalog module
 * that default-exports `defineMessages(...)`) in a module that is not a catalog.
 *
 * @param options - See {@link RewriteOptions}.
 * @returns The new source and its map, or `null` when nothing changed.
 */
export async function rewriteNamespaceImports(
  options: RewriteOptions,
): Promise<{ readonly code: string; readonly map: object } | null> {
  const { index, setup, file, source } = options;
  const names = await options.index.specifierNames();
  if (names.size === 0 || ![...names].some((name) => source.includes(name))) return null;
  const dir = path.dirname(file);
  const candidates = requestsOf(file, source).filter((request) => {
    const specifier = source.slice(request.start + 1, request.end - 1);
    return !SPECIFIER_QUERY_RE.test(specifier) && names.has(lastSegment(specifier));
  });
  if (candidates.length === 0) return null;
  const resolved = await Promise.all(
    candidates.map((request) =>
      resolveWith(options.resolver, dir, source.slice(request.start + 1, request.end - 1)),
    ),
  );
  const known = (await index.load()).byFile;
  // A catalog file added since the listing (a dev server): list again.
  const added = resolved.some(
    (target) =>
      target !== undefined &&
      !known.has(fileKey(target)) &&
      isCatalogModule(target, setup.config, setup.root, setup.workspaceRoot),
  );
  if (added) index.reset();
  const marked = await Promise.all(
    candidates.map(async (request, at) => {
      const target = resolved[at];
      if (target === undefined || QUERY_RE.test(target)) return undefined;
      if ((await index.moduleAt(target)) === undefined) return undefined;
      // Read again if the file changed since another module asked.
      refresh(index, target);
      options.addDependency(target);
      return (await index.namespaceOf(target, file)) === undefined
        ? undefined
        : { start: request.start, end: request.end, target };
    }),
  );
  let output: MagicString | undefined;
  for (const request of marked) {
    if (request === undefined) continue;
    output ??= new MagicString(source);
    const specifier = source.slice(request.start + 1, request.end - 1);
    if (specifier.startsWith(".")) output.appendLeft(request.end - 1, USE_QUERY);
    else {
      // A package import (`#locales/checkout`) or export (`@acme/kit/locales/forms`): the file it
      // resolved to, so no bundler has to map a specifier that carries a query.
      output.overwrite(
        request.start + 1,
        request.end - 1,
        `${relativeSpecifier(dir, request.target)}${USE_QUERY}`,
      );
    }
  }
  if (output === undefined) return null;
  return {
    code: output.toString(),
    map: output.generateMap({ hires: "boundary", source: file, includeContent: true }),
  };
}

/** A relative import specifier of `file` from a module in `dir` (POSIX, `./` first). */
function relativeSpecifier(dir: string, file: string): string {
  const relative = path.relative(dir, file).replaceAll("\\", "/");
  return relative.startsWith("../") ? relative : `./${relative}`;
}

/**
 * The module a `?typedintl-ns` or `?typedintl-def` request of a catalog file names, or `null` for
 * any other request.
 *
 * @param index - The namespace index.
 * @param file - The catalog file (absolute).
 * @param query - The request's query.
 * @param addDependency - Rebuilds the definition when a catalog file of the namespace changes.
 * @returns The module's code.
 */
export async function namespaceModuleCode(
  index: NamespaceIndex,
  file: string,
  query: string | undefined,
  addDependency: (file: string) => void,
): Promise<string | null> {
  if (query === USE_QUERY) return startCode(`./${path.basename(file)}${DEFINE_QUERY}`);
  if (query !== DEFINE_QUERY) return null;
  const found = await index.moduleAt(file);
  const files = found === undefined ? undefined : (await index.load()).byId.get(found.id);
  if (files === undefined) {
    throw new Error(`[typedintl] ${file} is no longer a catalog module of the config`);
  }
  for (const locale of files.locales.values()) addDependency(locale);
  const dir = path.dirname(file);
  return defineCode(
    files,
    (locale) => relativeSpecifier(dir, locale),
    await namespaceRevision(files),
  );
}
