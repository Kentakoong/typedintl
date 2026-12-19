import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { MagicString } from "magic-string";
import { parseSync } from "oxc-parser";
import type { BuildSetup } from "../precompile/setup.js";
import { isCatalogModule } from "../precompile/transform.js";
import {
  DEFINE_QUERY,
  USE_QUERY,
  type NamespaceFiles,
  type NamespaceIndex,
  bundledCode,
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
const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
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

/**
 * The module requests of `source` (imports, re-exports and, unless `dynamic` is `false`, `import()`
 * of a string literal).
 */
function requestsOf(file: string, source: string, dynamic = true): Request[] {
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
  for (const entry of dynamic ? module.dynamicImports : []) {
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
  readonly setup: Pick<BuildSetup, "config" | "root" | "workspaceRoot" | "precompile">;
  /** The importing module (absolute). */
  readonly file: string;
  readonly source: string;
  /** The bundler's resolver; without one only relative specifiers resolve. */
  readonly resolver: ImportResolver | undefined;
  /** Rebuilds the importer when a catalog file it imports changes. */
  readonly addDependency: (file: string) => void;
  /**
   * Whether the browser compilation precompiles ICU when this one does not: a server compilation of
   * `precompile: "client"`, which keeps the parser and so compiles a route's words for the browser.
   */
  readonly clientPrecompiled?: boolean | undefined;
}

/**
 * Appends `?typedintl-ns` to each import of a namespace module (a default-locale catalog module
 * that default-exports `defineMessages(...)`) in a module that is not a catalog. A route segment of
 * the App Router (see {@link isRouteSegment}) whose Client Components import namespaces also
 * sends their words with its RSC payload (see {@link wrapRouteSegment}).
 *
 * @param options - See {@link RewriteOptions}.
 * @returns The new source and its map, or `null` when nothing changed.
 */
export async function rewriteNamespaceImports(
  options: RewriteOptions,
): Promise<{ readonly code: string; readonly map: object } | null> {
  const { index, file, source } = options;
  const names = await index.specifierNames();
  if (names.size === 0) return null;
  const output = new MagicString(source);
  const marked = [...names].some((name) => source.includes(name))
    ? await markNamespaceImports(options, names, output)
    : false;
  const wrapped = isRouteSegment(options) && (await wrapRouteSegment(options, names, output));
  if (!marked && !wrapped) return null;
  return {
    code: output.toString(),
    map: output.generateMap({ hires: "boundary", source: file, includeContent: true }),
  };
}

/** Marks each import of a namespace module in `output`; `true` when one was marked. */
async function markNamespaceImports(
  options: RewriteOptions,
  names: ReadonlySet<string>,
  output: MagicString,
): Promise<boolean> {
  const { index, setup, file, source } = options;
  const dir = path.dirname(file);
  const candidates = requestsOf(file, source).filter((request) => {
    const specifier = source.slice(request.start + 1, request.end - 1);
    return !SPECIFIER_QUERY_RE.test(specifier) && names.has(lastSegment(specifier));
  });
  if (candidates.length === 0) return false;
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
  let changed = false;
  for (const request of marked) {
    if (request === undefined) continue;
    changed = true;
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
  return changed;
}

/** A route segment file of the App Router, relative to the project: `app/` or `src/app/`. */
const ROUTE_SEGMENT_RE =
  /^(?:src\/)?app\/(?:[^/]+\/)*(?:page|layout|template|default)\.[cm]?[jt]sx?$/u;
/** A `"use client"` or `"use server"` directive opening a module (after comments). */
const DIRECTIVE_RE = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*(["'])use (client|server)\1/u;

const directiveOf = (source: string): string | undefined => DIRECTIVE_RE.exec(source)?.[2];

/** Whether the module is a route segment (page, layout, template, default) the server renders. */
function isRouteSegment(options: RewriteOptions): boolean {
  const relative = path.relative(options.setup.root, options.file).replaceAll("\\", "/");
  return ROUTE_SEGMENT_RE.test(relative) && directiveOf(options.source) === undefined;
}

/** Most modules one route segment's walk reads. */
const MAX_WALK = 2000;

/** A module's static import specifiers and its directive, if any. */
interface ModuleImports {
  readonly specifiers: readonly string[];
  readonly directive?: string | undefined;
}

/** The specifiers of `source`'s static imports. */
const specifiersOf = (file: string, source: string): string[] =>
  requestsOf(file, source, false).map((request) =>
    source.slice(request.start + 1, request.end - 1),
  );

/** {@link ModuleImports} as last read, by file (with its stat). */
const walked = new Map<string, ModuleImports & { readonly stat: string }>();

/** The static imports of `file` and its directive, read once per change. */
function readModule(file: string): ModuleImports | undefined {
  const stat = statOf(file);
  if (stat === "") return undefined;
  const cached = walked.get(file);
  if (cached?.stat === stat) return cached;
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  const directive = directiveOf(source);
  const entry = { stat, specifiers: specifiersOf(file, source), directive };
  // Bounded: an app's modules, as many as one walk reads.
  if (walked.size >= MAX_WALK * 4) walked.clear();
  walked.set(file, entry);
  return entry;
}

/** The app's own code modules (not `node_modules`) `file`'s imports resolve to, by specifier. */
async function codeImports(
  resolver: RewriteOptions["resolver"],
  file: string,
  specifiers: readonly string[],
): Promise<{ readonly specifier: string; readonly target: string }[]> {
  const dir = path.dirname(file);
  const targets = await Promise.all(
    specifiers
      .filter((specifier) => !SPECIFIER_QUERY_RE.test(specifier))
      .map(async (specifier) => ({
        specifier,
        target: await resolveWith(resolver, dir, specifier),
      })),
  );
  return targets.filter(
    (found): found is { specifier: string; target: string } =>
      found.target !== undefined &&
      !QUERY_RE.test(found.target) &&
      CODE_EXT_RE.test(found.target) &&
      !NODE_MODULES_RE.test(found.target),
  );
}

/** Whether an import is of a namespace a page sends: a bundled one's words are in its chunk. */
const isSent = async (index: NamespaceIndex, target: string, file: string): Promise<boolean> =>
  (await index.namespaceOf(target, file)) !== undefined && !(await index.isBundled(target));

/**
 * The default-locale catalog modules of the namespaces a route segment's Client Components import:
 * the modules its static imports reach, from the first `"use client"` module on (a Server
 * Component's namespaces render on the server). `node_modules` and `import()` are not followed.
 */
async function clientNamespaces(
  options: RewriteOptions,
  names: ReadonlySet<string>,
): Promise<string[]> {
  const { index, file: root, source } = options;
  const found = new Set<string>();
  const seen = new Set<string>();
  const queue: [file: string, client: boolean][] = [[root, false]];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [file, inClient] = next;
    const key = `${inClient ? "c" : "s"}${file}`;
    if (seen.has(key) || seen.size >= MAX_WALK) continue;
    seen.add(key);
    const read = file === root ? { specifiers: specifiersOf(file, source) } : readModule(file);
    if (read === undefined || read.directive === "server") continue;
    if (file !== root) options.addDependency(file);
    const client = inClient || read.directive === "client";
    // oxlint-disable-next-line no-await-in-loop -- One module's imports at a time, as they are read.
    for (const { specifier, target } of await codeImports(
      options.resolver,
      file,
      read.specifiers,
    )) {
      // oxlint-disable-next-line no-await-in-loop -- The index is loaded once; a lookup each.
      if ((await index.moduleAt(target)) === undefined) queue.push([target, client]);
      else if (
        client &&
        names.has(lastSegment(specifier)) &&
        // oxlint-disable-next-line no-await-in-loop -- As above.
        (await isSent(index, target, file))
      ) {
        found.add(target);
      }
    }
  }
  return [...found].toSorted();
}

/** A route segment's file name, and its kind. */
const SEGMENT_FILE_RE = /^(layout|template|page|default)\.[cm]?[jt]sx?$/u;
/** How deep each kind renders in its directory: a layout holds its template, which holds the page. */
const SEGMENT_DEPTH: Readonly<Record<string, number>> = {
  layout: 0,
  template: 1,
  page: 2,
  default: 2,
};

/** The names in `dir`, none when it cannot be read. */
function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** The App Router's locale segment, whose layouts render again when the locale changes. */
const LOCALE_SEGMENT = "[locale]";

/**
 * The layouts and templates the App Router renders around the segment `file` that render again
 * whenever its locale changes: in its directory (those that hold it) and in each one above, up to
 * the `[locale]` segment's directory. One above it (a root layout) does not render on a locale
 * switch in the browser, and without a `[locale]` segment there is none.
 */
function enclosingSegments(root: string, file: string): string[] {
  const relative = path.relative(root, file).replaceAll("\\", "/");
  const own = SEGMENT_FILE_RE.exec(path.basename(file))?.[1];
  const dirs = relative.split("/").slice(0, -1);
  const locale = dirs.indexOf(LOCALE_SEGMENT);
  if (!/^(?:src\/)?app\//u.test(relative) || own === undefined || locale === -1) return [];
  const found: string[] = [];
  for (let at = dirs.length; at > locale; at--) {
    const dir = path.join(root, ...dirs.slice(0, at));
    // In the segment's own directory, only what holds it; above, every layout and template.
    const depth = at === dirs.length ? (SEGMENT_DEPTH[own] ?? 0) : 2;
    for (const name of namesIn(dir)) {
      const kind = SEGMENT_FILE_RE.exec(name)?.[1];
      if ((kind === "layout" || kind === "template") && (SEGMENT_DEPTH[kind] ?? 0) < depth) {
        found.push(path.join(dir, name));
      }
    }
  }
  return found;
}

/**
 * The default export `withRouteWords` wraps: an `export default` declaration (one given as
 * `export { x as default }` is left as it is), in the module's AST.
 */
function wrappableExport(
  file: string,
  source: string,
):
  | Extract<
      ReturnType<typeof parseSync>["program"]["body"][number],
      { type: "ExportDefaultDeclaration" }
    >
  | undefined {
  const { program } = parseSync(path.basename(file), source);
  return program.body.find((node) => node.type === "ExportDefaultDeclaration");
}

/**
 * The namespaces the layouts and templates around a route segment send (see
 * {@link enclosingSegments}). Whenever the segment renders in a locale the browser has no words
 * in yet, they render too, in the same request: the locale is a param of theirs, or a refresh
 * renders every segment. And they render first, so their words are seeded before the segment's
 * Client Components hydrate.
 */
async function enclosingNamespaces(
  options: RewriteOptions,
  names: ReadonlySet<string>,
): Promise<Set<string>> {
  const sent = new Set<string>();
  for (const file of enclosingSegments(options.setup.root, options.file)) {
    options.addDependency(file);
    let source: string;
    try {
      source = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const segment = { ...options, file, source };
    // A segment that is not wrapped (a Client Component, `export { x as default }`) sends nothing.
    if (!isRouteSegment(segment) || wrappableExport(file, source) === undefined) continue;
    // oxlint-disable-next-line no-await-in-loop -- A few segments, each walk reading the last's cache.
    for (const found of await clientNamespaces(segment, names)) sent.add(found);
  }
  return sent;
}

/** The binding the wrapped segment's own default export takes, when it has no name. */
const ROUTE_BINDING = "__typedintl_segment";

/**
 * Wraps a route segment's default export with `withRouteWords` (`@typedintl/core/providers/next`)
 * when its Client Components import namespaces: the segment renders their words, in the request's
 * locale, into its RSC payload, so the browser has them before hydration and on a client
 * navigation, beside the route's code instead of after it. A default export given as `export {
 * x as default }` is left as it is.
 *
 * @returns `true` when the segment was wrapped.
 */
async function wrapRouteSegment(
  options: RewriteOptions,
  names: ReadonlySet<string>,
  output: MagicString,
): Promise<boolean> {
  const { file, source } = options;
  const declaration = wrappableExport(file, source);
  if (declaration === undefined) return false;
  const enclosing = await enclosingNamespaces(options, names);
  const files = (await clientNamespaces(options, names)).filter((found) => !enclosing.has(found));
  if (files.length === 0) return false;
  const inner = declaration.declaration;
  const named =
    (inner.type === "FunctionDeclaration" || inner.type === "ClassDeclaration") && inner.id !== null
      ? inner.id.name
      : undefined;
  // `export default function Page() {}` keeps its declaration (hoisted); anything else is bound.
  output.overwrite(
    declaration.start,
    inner.start,
    named === undefined ? `const ${ROUTE_BINDING} = ` : "",
  );
  const dir = path.dirname(file);
  const imports = files.map(
    (target, at) =>
      `import __typedintl_words${at} from ${JSON.stringify(`${relativeSpecifier(dir, target)}${USE_QUERY}`)};`,
  );
  const list = files.map((_, at) => `__typedintl_words${at}`).join(", ");
  output.append(
    [
      ";",
      `import { withRouteWords as __typedintl_withRouteWords } from "@typedintl/core/providers/next";`,
      ...(routeCompiled(options) === ROUTE_PARSER
        ? [`import { parseICU as ${ROUTE_PARSER} } from "@typedintl/core/syntax/icu";`]
        : []),
      ...imports,
      `export default __typedintl_withRouteWords(${named ?? ROUTE_BINDING}, [${list}], ${routeCompiled(options)});`,
      "",
    ].join("\n"),
  );
  return true;
}

/** The binding of the server's `parseICU`, passed to `withRouteWords` (see {@link routeCompiled}). */
const ROUTE_PARSER = "__typedintl_parseICU";

/**
 * How the browser formats the route's words (`withRouteWords`' third argument): `true` from the
 * precompiled ICU the server's registry holds, the server's `parseICU` when only the browser is
 * precompiled (the server compilation keeps the parser, so importing it adds nothing), `false`
 * with the browser's own parser.
 */
function routeCompiled(options: RewriteOptions): string {
  if (options.setup.precompile) return "true";
  return options.clientPrecompiled === true ? ROUTE_PARSER : "false";
}

/** A relative import specifier of `file` from a module in `dir` (POSIX, `./` first). */
export function relativeSpecifier(dir: string, file: string): string {
  const relative = path.relative(dir, file).replaceAll("\\", "/");
  return relative.startsWith("../") ? relative : `./${relative}`;
}

/** The runtime's own modules: what a main-language file imports `defineMessages` from. */
const RUNTIME_RE = /^@typedintl\//u;

/**
 * The app's modules the words of `files` are made of besides those files: what they import, and
 * what that imports (a product name, a shared label), sorted.
 */
async function importedByWords(
  files: NamespaceFiles,
  resolver: ImportResolver | undefined,
): Promise<string[]> {
  const own = new Set(files.locales.values());
  const seen = new Set(own);
  for (const file of seen) {
    if (seen.size >= MAX_WALK) break;
    const specifiers = readModule(file)?.specifiers.filter((name) => !RUNTIME_RE.test(name)) ?? [];
    // oxlint-disable-next-line no-await-in-loop -- One module's imports at a time, as they are read.
    for (const { target } of await codeImports(resolver, file, specifiers)) seen.add(target);
  }
  return [...seen].filter((file) => !own.has(file)).toSorted();
}

/**
 * The module a `?typedintl-ns` or `?typedintl-def` request of a catalog file names, or `null` for
 * any other request.
 *
 * @param index - The namespace index.
 * @param file - The catalog file (absolute).
 * @param query - The request's query.
 * @param bundler - `addDependency` rebuilds the definition when a file its words are made of
 *   changes; `resolver` resolves what the catalog files import.
 * @returns The module's code.
 */
export async function namespaceModuleCode(
  index: NamespaceIndex,
  file: string,
  query: string | undefined,
  { addDependency, resolver }: Pick<RewriteOptions, "addDependency" | "resolver">,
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
  const specifierOf = (locale: string): string => relativeSpecifier(dir, locale);
  // The option may have been written or removed since (a dev server).
  refresh(index, file);
  if (await index.isBundled(file)) return bundledCode(files, { specifierOf });
  // Words loaded before one of these changed are stale: it is in the revision, as the files are.
  const imported = await importedByWords(files, resolver);
  for (const module of imported) addDependency(module);
  return defineCode(files, specifierOf, await namespaceRevision(files, imported));
}
