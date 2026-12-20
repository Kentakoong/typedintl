import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { keepsParserImporter, SPECIFIER_CONTENT_RE } from "../precompile/redirect.js";
import {
  loadBuildSetup,
  type BuildSetup,
  type TypedintlBuildOptions,
  isWorkspaceCatalogModule,
} from "../precompile/setup.js";
import {
  ICU_SPECIFIER,
  PRECOMPILED_SPECIFIER,
  catalogGlobs,
  isPrecompileTarget,
} from "../precompile/transform.js";
import { compileGlobs, expandBraces, normalizePosixPath } from "../project/source-provider.js";
import { escapeControls } from "../terminal-text.js";
import { NAMESPACE_QUERY_RE, NamespaceIndex } from "./namespace-index.js";
import type { TypedintlLoaderOptions } from "./next-loader.js";

export type { TypedintlBuildOptions as WithTypedintlOptions } from "../precompile/setup.js";

/** The parts of a Next.js config `withTypedintl` reads and extends (structural, no `next` import). */
export interface NextConfigLike {
  webpack?: ((config: never, context: never) => unknown) | null | undefined;
  turbopack?: object | undefined;
  compiler?: { readonly define?: Record<string, unknown> | undefined } | undefined;
}

/**
 * `compiler` with `__TYPEDINTL_DEV__` defined on the dev server: a Next.js client has no `process`
 * for typedintl's development checks to see, and the mark turns them on there (webpack and
 * Turbopack both read `compiler.define`; Next serializes each value). Builds get nothing.
 */
function compilerFor(
  compiler: NextConfigLike["compiler"],
  phase: string,
): NextConfigLike["compiler"] {
  if (phase !== "phase-development-server") return compiler;
  return { ...compiler, define: { ...compiler?.define, __TYPEDINTL_DEV__: true } };
}

/** A Next.js config object, or the function form `(phase, { defaultConfig }) => config`. */
export type NextConfigInput<Config extends object> =
  | Config
  | ((phase: string, context: { defaultConfig: object }) => Config | Promise<Config>);

interface WebpackConfigLike {
  module?: { rules?: unknown[] };
  resolve?: { alias?: Record<string, unknown> | unknown[] };
}

type WebpackFn = (config: WebpackConfigLike, context: unknown) => WebpackConfigLike;

interface TurbopackLike {
  rules?: Record<string, unknown>;
  resolveAlias?: Record<string, unknown>;
}

interface Loader {
  readonly loader: string;
  readonly options: TypedintlLoaderOptions;
}

/**
 * One loader per job: catalog modules, JSON catalogs, `exclude`d importers, imports of namespace
 * modules, and the modules those imports name.
 */
interface Loaders {
  readonly catalog: Loader;
  readonly json: Loader | undefined;
  readonly redirect: Loader | undefined;
  readonly importer: Loader;
  readonly namespace: Loader;
}

/**
 * The loaders of the client compilation, and with `precompile: "client"` those of the server
 * compilations (which check catalogs and register nothing).
 */
interface NextLoaders {
  readonly client: Loaders;
  readonly server: Loaders | undefined;
}

/** A Turbopack rule condition (Next 16+), as `withTypedintl` writes them. */
type TurbopackCondition =
  | string
  | { readonly path: RegExp }
  | { readonly content: RegExp }
  | { readonly query: RegExp }
  | { readonly not: TurbopackCondition }
  | { readonly all: readonly TurbopackCondition[] }
  | { readonly any: readonly TurbopackCondition[] };

const LEADING_RELATIVE_RE = /^(?:\.\.?\/)+/u;
/**
 * An App Router route segment (page, layout, template, default): the importer loader sends the
 * words of its Client Components' namespaces with it, whatever it imports itself. Flag-free, like
 * `pathPattern`; the loader checks that the segment is in the project's `app` or `src/app`.
 */
const ROUTE_SEGMENT_PATH =
  // oxlint-disable-next-line eslint/require-unicode-regexp -- passed to Turbopack
  /[\\/]app[\\/](?:[^\\/]+[\\/])*(?:page|layout|template|default)\.[cm]?[jt]sx?$/;
const NODE_MODULES_RE = /[\\/]node_modules[\\/]/u;
const REGEX_META_RE = /[$()*+.?[\\\]^{|}]/gu;
// Flag-free on purpose, like `pathPattern`: Turbopack hands patterns to its Rust regex engine.
// oxlint-disable-next-line eslint/require-unicode-regexp -- passed to Turbopack
const TURBOPACK_NAMESPACE_QUERY = /[?&]typedintl-(?:ns|def)(?:&|$)/;
// oxlint-disable-next-line eslint/require-unicode-regexp -- passed to Turbopack
const TURBOPACK_CODE_PATH = /\.[cm]?[jt]sx?$/;
const JSON_PATH_RE = /\.json$/u;
const CODE_EXT_RE = /\.[cm]?[jt]sx?$/u;
const CODE_EXTENSIONS = "{ts,tsx,mts,cts,js,jsx,mjs,cjs}";

const isWebpackConfig = (value: unknown): value is WebpackConfigLike =>
  typeof value === "object" && value !== null;

/** Path of the loader module next to this file (`dist/next-loader.js`, or the source in tests). */
function loaderPath(): string {
  const built = path.join(import.meta.dirname, "next-loader.js");
  if (existsSync(built)) return built;
  return path.join(import.meta.dirname, "next-loader.ts");
}

/** Major version of the `next` installed for `root`, if it resolves. */
function nextMajor(root: string): number | undefined {
  try {
    const file = createRequire(path.join(root, "package.json")).resolve("next/package.json");
    const pkg: unknown = JSON.parse(readFileSync(file, "utf8"));
    const version: unknown =
      typeof pkg === "object" && pkg !== null ? Reflect.get(pkg, "version") : undefined;
    return typeof version === "string" ? Number(version.split(".")[0]) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Regex for Turbopack's `path` condition (matched anywhere in the project-relative path): the
 * globs without leading `./`/`../`, anchored at a path segment and the end. The loader re-checks
 * the exact globs.
 */
function pathPattern(globs: readonly string[]): RegExp {
  const parts = compileGlobs(globs.map((glob) => glob.replace(LEADING_RELATIVE_RE, ""))).map(
    (re) => `(?:^|/)${re.source.replace(/^\^/u, "")}`,
  );
  // Flag-free on purpose: Turbopack hands the pattern and its flags to its Rust regex engine.
  // The globs only produce ASCII syntax (`[^/]`, `(?:...)`, escapes), so `u` would change nothing.
  // oxlint-disable-next-line eslint/require-unicode-regexp -- passed to Turbopack, see above
  return new RegExp(parts.join("|"));
}

function appendRule(rules: Record<string, unknown>, key: string, rule: object): void {
  const existing = rules[key];
  if (existing === undefined) {
    rules[key] = rule;
    return;
  }
  const list: unknown[] = Array.isArray(existing) ? existing : [existing];
  rules[key] = [...list, rule];
}

/**
 * Turbopack's `content` condition for modules that may import a namespace module: a string literal
 * ending in one of `names` (see `NamespaceIndex.specifierNames`). `undefined` when there are none.
 */
function namespaceImportPattern(names: ReadonlySet<string>): RegExp | undefined {
  if (names.size === 0) return undefined;
  const alternatives = [...names].map((name) => name.replaceAll(REGEX_META_RE, "\\$&")).join("|");
  // oxlint-disable-next-line eslint/require-unicode-regexp -- passed to Turbopack, see `pathPattern`
  return new RegExp(`["'/](?:${alternatives})(?:\\.[cm]?[jt]sx?)?["'?]`);
}

/** Next 16+: one rule per job, scoped by `condition` (never `node_modules` for catalogs). */
function conditionRules(
  globs: readonly string[],
  setup: BuildSetup,
  { loaders, importers }: { readonly loaders: Loaders; readonly importers: RegExp | undefined },
  scope?: TurbopackCondition,
) {
  const catalogs = { path: pathPattern(globs) };
  const marked = { query: TURBOPACK_NAMESPACE_QUERY };
  const within = (first: TurbopackCondition, ...rest: TurbopackCondition[]): TurbopackCondition => {
    if (scope !== undefined) return { all: [scope, first, ...rest] };
    return rest.length === 0 ? first : { all: [first, ...rest] };
  };
  // An app with namespace modules marks their imports; the catalog loader leaves marked ones alone.
  const unmarked: TurbopackCondition[] = importers === undefined ? [] : [{ not: marked }];
  const rules: [string, object][] = [
    [
      "*",
      {
        condition: within(
          { not: "foreign" },
          { not: { path: JSON_PATH_RE } },
          catalogs,
          ...unmarked,
        ),
        loaders: [loaders.catalog],
      },
    ],
  ];
  if (loaders.json !== undefined) {
    const condition = within({ not: "foreign" }, catalogs);
    rules.push(["*.json", { condition, loaders: [loaders.json], as: "*.js" }]);
  }
  if (loaders.redirect !== undefined) {
    if (setup.exclude.length > 0) {
      rules.push([
        "*",
        { condition: within({ path: pathPattern(setup.exclude) }), loaders: [loaders.redirect] },
      ]);
    }
    // Dependencies keep the parser, as with Vite: only those that name the specifier are loaded.
    rules.push([
      "*",
      {
        condition: within("foreign", { content: SPECIFIER_CONTENT_RE }),
        loaders: [loaders.redirect],
      },
    ]);
  }
  if (importers !== undefined) {
    rules.push(
      // The modules a marked import names (built in memory by the loader).
      [
        "*",
        { condition: within({ not: "foreign" }, marked, catalogs), loaders: [loaders.namespace] },
      ],
      [
        "*",
        {
          condition: within(
            { not: "foreign" },
            { path: TURBOPACK_CODE_PATH },
            { not: catalogs },
            { not: marked },
            { any: [{ content: importers }, { path: ROUTE_SEGMENT_PATH }] },
          ),
          loaders: [loaders.importer],
        },
      ],
    );
  }
  return rules;
}

/**
 * Next 16+ rules: one set for every compilation, or with `precompile: "client"` one set for the
 * browser (precompiled) and one for the server (checked only, the parser kept).
 */
function conditionRuleSets(
  globs: readonly string[],
  setup: BuildSetup,
  loaders: NextLoaders,
  importers: RegExp | undefined,
) {
  const client = { loaders: loaders.client, importers };
  if (loaders.server === undefined) return conditionRules(globs, setup, client);
  return [
    ...conditionRules(globs, setup, client, "browser"),
    ...conditionRules(globs, setup, { loaders: loaders.server, importers }, { not: "browser" }),
  ];
}

/**
 * Next 15 matches a rule key with a `/` against the path relative to the project, written with a
 * leading `./` (`./src/...`); keys without it never match. The glob is normalized as the CLI reads
 * it first (`/locales/*.json` and `./locales/*.json` both become `./locales/*.json`).
 *
 * A glob above the project (`../shared/locales/*.json`, a monorepo package) keeps its `../`: the
 * relative path Turbopack matches is written the same way for a file above the project, and
 * Turbopack only reads such a file when `turbopack.root` contains it (Next's docs: files outside
 * the root are not resolved). Next 16 uses {@link pathPattern} instead, which drops the leading
 * `./` and `../` segments and matches the rest anywhere in the path.
 */
function ruleKey(glob: string): string {
  const norm = normalizePosixPath(glob);
  return norm.startsWith("../") ? norm : `./${norm}`;
}

/**
 * Next 15 has no rule `condition`: one rule per glob instead (`./src/...` keys never match
 * `./node_modules/...`).
 */
function globRules(globs: readonly string[], setup: BuildSetup, loaders: Loaders) {
  const rules: [string, object][] = [];
  const add = (glob: string, json: boolean): void => {
    if (!json) rules.push([glob, { loaders: [loaders.catalog] }]);
    else if (loaders.json !== undefined) {
      rules.push([glob, { loaders: [loaders.json], as: "*.js" }]);
    }
  };
  for (const glob of globs.flatMap((pattern) => expandBraces(pattern))) {
    const key = ruleKey(glob);
    if (JSON_PATH_RE.test(key)) add(key, true);
    else if (CODE_EXT_RE.test(key)) add(key, false);
    else {
      add(`${key}.${CODE_EXTENSIONS}`, false);
      add(`${key}.json`, true);
    }
  }
  // Next 15 has no `foreign` or `content` condition: `node_modules` importers get the alias there.
  const { redirect } = loaders;
  if (redirect !== undefined) {
    for (const glob of setup.exclude) rules.push([ruleKey(glob), { loaders: [redirect] }]);
  }
  return rules;
}

/**
 * The catalog globs of the app and of the workspace's other projects (packages it imports words
 * from), each relative to the app's root.
 */
function workspaceCatalogGlobs(setup: BuildSetup): string[] {
  return [
    ...catalogGlobs(setup.config),
    ...setup.projects.flatMap((project) => {
      const prefix = path.relative(setup.root, project.root).replaceAll("\\", "/");
      return catalogGlobs(project.config).map((glob) => `${prefix}/${glob.replace(/^\.\//u, "")}`);
    }),
  ];
}

function turbopackConfig(
  turbopack: TurbopackLike,
  setup: BuildSetup,
  loaders: NextLoaders,
  namespaceNames: ReadonlySet<string>,
): TurbopackLike {
  const globs = workspaceCatalogGlobs(setup);
  const major = nextMajor(setup.root);
  const rules: Record<string, unknown> = { ...turbopack.rules };
  // Next 15 has no rule conditions: every compilation is precompiled there, and namespace modules
  // import as themselves (no rule can tell a marked import from the file).
  const next15 = major !== undefined && major < 16;
  const ours = next15
    ? globRules(globs, setup, loaders.client)
    : conditionRuleSets(globs, setup, loaders, namespaceImportPattern(namespaceNames));
  for (const [key, rule] of ours) appendRule(rules, key, rule);
  if (!setup.precompile) return { ...turbopack, rules };
  // A conditional alias (the browser only) where the server keeps the parser.
  const target =
    loaders.server === undefined || next15
      ? PRECOMPILED_SPECIFIER
      : { browser: PRECOMPILED_SPECIFIER };
  return {
    ...turbopack,
    rules,
    resolveAlias: { ...turbopack.resolveAlias, [ICU_SPECIFIER]: target },
  };
}

/**
 * Webpack rules for namespaces: the importer loader marks each import of a namespace module in the
 * app's code, and the namespace loader builds the modules the marks name.
 */
function namespaceWebpackRules(setup: BuildSetup, loaders: Loaders): object[] {
  const isCatalog = (file: string): boolean => isWorkspaceCatalogModule(setup, file);
  return [
    {
      test: isCatalog,
      resourceQuery: NAMESPACE_QUERY_RE,
      enforce: "pre",
      use: [loaders.namespace],
    },
    {
      test: (file: string) =>
        CODE_EXT_RE.test(file) && !NODE_MODULES_RE.test(file) && !isCatalog(file),
      resourceQuery: { not: [NAMESPACE_QUERY_RE] },
      enforce: "pre",
      use: [loaders.importer],
    },
  ];
}

function addWebpackRules(
  out: WebpackConfigLike,
  setup: BuildSetup,
  loaders: Loaders,
  namespaces: boolean,
): void {
  const { root } = setup;
  out.module ??= {};
  out.module.rules ??= [];
  out.module.rules.push({
    test: (file: string) =>
      !file.endsWith(".json") &&
      [setup, ...setup.projects].some((project) => isPrecompileTarget(file, project)),
    // A marked import of a namespace module is the namespace, not the words.
    ...(namespaces && { resourceQuery: { not: [NAMESPACE_QUERY_RE] } }),
    enforce: "pre",
    use: [loaders.catalog],
  });
  if (loaders.json !== undefined) {
    out.module.rules.push({
      test: (file: string) => file.endsWith(".json") && isWorkspaceCatalogModule(setup, file),
      type: "javascript/auto",
      use: [loaders.json],
    });
  }
  if (loaders.redirect !== undefined) {
    out.module.rules.push({
      test: (file: string) => keepsParserImporter(file, root, setup.exclude),
      enforce: "pre",
      use: [loaders.redirect],
    });
  }
  if (namespaces) out.module.rules.push(...namespaceWebpackRules(setup, loaders));
}

/**
 * The warning for an app with namespace modules built by Turbopack on Next.js 15, which has no
 * rule conditions: a namespace import stays the default-locale module, so every locale renders
 * that locale's words (a build says nothing else; `next dev` warns per namespace).
 *
 * @param state - Next.js's major version (`undefined`: unknown), whether Turbopack runs (Next sets
 *   `TURBOPACK`), and how many namespace modules the app has.
 * @returns The warning, or `undefined`.
 */
function next15TurbopackWarning(state: {
  readonly major: number | undefined;
  readonly turbopack: boolean;
  readonly namespaces: number;
}): string | undefined {
  if (state.major === undefined || state.major >= 16 || !state.turbopack) return undefined;
  if (state.namespaces === 0) return undefined;
  return `[typedintl] Turbopack on Next.js ${String(state.major)} cannot load namespaces per locale (it has no rule conditions): every locale renders the default locale's words. Use Next.js 16, or webpack (\`next dev\` and \`next build\` without \`--turbopack\`).`;
}

/** Whether a webpack compilation is one of Next's server compilations (`context.isServer`). */
const isServerCompilation = (context: unknown): boolean =>
  typeof context === "object" && context !== null && Reflect.get(context, "isServer") === true;

function webpackFor(
  userWebpack: NextConfigLike["webpack"],
  setup: BuildSetup,
  loaders: NextLoaders,
  namespaces: boolean,
) {
  const webpack: WebpackFn = (webpackConfig, webpackContext) => {
    const returned: unknown =
      typeof userWebpack === "function"
        ? Reflect.apply(userWebpack, undefined, [webpackConfig, webpackContext])
        : webpackConfig;
    const out = isWebpackConfig(returned) ? returned : webpackConfig;
    const server = isServerCompilation(webpackContext) ? loaders.server : undefined;
    addWebpackRules(out, setup, server ?? loaders.client, namespaces);
    if (setup.precompile && server === undefined) {
      out.resolve ??= {};
      const alias = out.resolve.alias ?? {};
      out.resolve.alias = Array.isArray(alias)
        ? [...alias, { name: ICU_SPECIFIER, alias: PRECOMPILED_SPECIFIER, onlyModule: true }]
        : { ...alias, [`${ICU_SPECIFIER}$`]: PRECOMPILED_SPECIFIER };
    }
    return out;
  };
  return webpack;
}

function loadersOf(
  setup: BuildSetup,
  options: TypedintlBuildOptions,
  register: boolean,
  clientPrecompiled = false,
): Loaders {
  const loader = loaderPath();
  const base: TypedintlLoaderOptions = {
    root: setup.root,
    ...(options.configPath === undefined ? {} : { configPath: options.configPath }),
    register,
  };
  return {
    catalog: { loader, options: base },
    // Every syntax: keys are checked and verified catalogs marked trusted, precompiled or not.
    json: { loader, options: { ...base, mode: "json" } },
    redirect: register
      ? { loader, options: { ...base, mode: "redirect", exclude: setup.exclude } }
      : undefined,
    importer: {
      loader,
      options: { ...base, mode: "importer", ...(clientPrecompiled ? { clientPrecompiled } : {}) },
    },
    namespace: { loader, options: { ...base, mode: "namespace" } },
  };
}

function loadersFor(setup: BuildSetup, options: TypedintlBuildOptions): NextLoaders {
  const client = loadersOf(setup, options, setup.precompile);
  const clientOnly = setup.precompile && options.precompile === "client";
  return { client, server: clientOnly ? loadersOf(setup, options, false, true) : undefined };
}

/**
 * Wrap a Next.js config so ICU catalogs are precompiled at build time, for webpack
 * (`next build --webpack`) and Turbopack (the default), server and client compilations alike.
 *
 * - A loader appends `registerCompiled({...IR})` to each catalog module (the `catalogs` globs of
 *   `typedintl.config.ts`, `.ts`/`.js` or `.json`) and fails the build on an invalid ICU message.
 * - For every syntax, and with `precompile: false`: a catalog key named `__proto__`,
 *   `constructor` or `prototype` fails the build, and verified catalogs (JSON, or modules built
 *   only from literal `const`s and exports) are marked with `trustedCatalog`, so loading them skips
 *   the runtime key scan.
 * - `@typedintl/core/syntax/icu` resolves to `@typedintl/core/syntax/icu/precompiled` (webpack
 *   `resolve.alias` with an exact `$` key, Turbopack `resolveAlias`), so no parser ships. The
 *   importers in `node_modules` (as with the Vite plugin; not on Turbopack with Next 15, which has
 *   no rule condition to select them) and those matching `exclude` are pointed at the real parser
 *   instead.
 * - With `precompile: "client"`, only the browser compilation is precompiled: the server ones
 *   (Node.js and edge) keep the parser and register no IR, and their catalogs are still checked
 *   and marked trusted. Webpack reads `isServer`; Turbopack (Next 16+) the `browser` rule
 *   condition. Turbopack with Next 15 has no rule conditions, so it precompiles every compilation.
 *
 * - Namespaces: an import of a default-locale catalog module that default-exports
 *   `defineMessages(...)`, from code that is not a catalog, becomes the namespace's handle
 *   (`defineNamespace(id, { locale: () => import(file) })`), built in memory as with the Vite
 *   plugin. A loader marks each such import (`?typedintl-ns`) after resolving it with the
 *   bundler's resolver, and builds the modules the marks name. Webpack, and Turbopack with Next 16+
 *   (its `query` rule condition); with Next 15, Turbopack imports the catalog as itself, so the
 *   handle carries the default locale only.
 *
 * `root` defaults to `process.cwd()`: pass `{ root: import.meta.dirname }` when running
 * `next build <dir>` from another directory.
 *
 * @param nextConfig - Your config object or config function.
 * @param options - Root, config path, `exclude` globs, and `precompile` (`false` keeps the parser
 *   everywhere, `"client"` in the server compilations).
 * @returns A config function for `next.config.ts`.
 * @example
 * ```ts
 * // next.config.ts
 * import { withTypedintl } from "@typedintl/cli/next";
 * export default withTypedintl({ reactStrictMode: true }, { root: import.meta.dirname });
 * ```
 */
export function withTypedintl<Config extends object>(
  nextConfig: NextConfigInput<Config>,
  options: TypedintlBuildOptions = {},
): (phase: string, context: { defaultConfig: object }) => Promise<Config> {
  return async (phase, context) => {
    const base = typeof nextConfig === "function" ? await nextConfig(phase, context) : nextConfig;
    const like: NextConfigLike = base;
    const setup = await loadBuildSetup(options, process.cwd());
    for (const warning of setup.warnings) console.warn(escapeControls(warning));
    const loaders = loadersFor(setup, options);
    const index = new NamespaceIndex({ ready: () => Promise.resolve(setup) });
    for (const problem of (await index.load()).problems) console.warn(escapeControls(problem));
    // Only an app with namespace modules gets their rules: a whole-catalog app is left as it was.
    const names = await index.specifierNames();
    const warning = next15TurbopackWarning({
      major: nextMajor(setup.root),
      turbopack: process.env["TURBOPACK"] !== undefined && process.env["TURBOPACK"] !== "",
      namespaces: names.size,
    });
    if (warning !== undefined) console.warn(warning);
    const compiler = compilerFor(like.compiler, phase);
    return {
      ...base,
      ...(compiler === undefined ? {} : { compiler }),
      webpack: webpackFor(like.webpack, setup, loaders, names.size > 0),
      turbopack: turbopackConfig(like.turbopack ?? {}, setup, loaders, names),
    };
  };
}
