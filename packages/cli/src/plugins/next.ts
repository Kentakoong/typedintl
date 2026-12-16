import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keepsParserImporter, SPECIFIER_CONTENT_RE } from "../precompile/redirect.js";
import {
  loadBuildSetup,
  type BuildSetup,
  type TypedintlBuildOptions,
} from "../precompile/setup.js";
import {
  ICU_SPECIFIER,
  PRECOMPILED_SPECIFIER,
  catalogGlobs,
  isCatalogModule,
  isPrecompileTarget,
} from "../precompile/transform.js";
import { compileGlobs, expandBraces, normalizePosixPath } from "../project/source-provider.js";
import { escapeControls } from "../terminal-text.js";
import type { TypedintlLoaderOptions } from "./next-loader.js";

export type { TypedintlBuildOptions as WithTypedintlOptions } from "../precompile/setup.js";

/** The parts of a Next.js config `withTypedintl` reads and extends (structural, no `next` import). */
export interface NextConfigLike {
  webpack?: ((config: never, context: never) => unknown) | null | undefined;
  turbopack?: object | undefined;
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

/** One loader per job: catalog modules, JSON catalogs, and `exclude`d importers. */
interface Loaders {
  readonly catalog: Loader;
  readonly json: Loader | undefined;
  readonly redirect: Loader | undefined;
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
  | { readonly not: TurbopackCondition }
  | { readonly all: readonly TurbopackCondition[] };

const LEADING_RELATIVE_RE = /^(?:\.\.?\/)+/u;
const JSON_PATH_RE = /\.json$/u;
const CODE_EXT_RE = /\.[cm]?[jt]sx?$/u;
const CODE_EXTENSIONS = "{ts,tsx,mts,cts,js,jsx,mjs,cjs}";

const isWebpackConfig = (value: unknown): value is WebpackConfigLike =>
  typeof value === "object" && value !== null;

/** Path of the loader module next to this file (`dist/next-loader.js`, or the source in tests). */
function loaderPath(): string {
  const built = fileURLToPath(new URL("next-loader.js", import.meta.url));
  if (existsSync(built)) return built;
  return fileURLToPath(new URL("next-loader.ts", import.meta.url));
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

/** Next 16+: one rule per job, scoped by `condition` (never `node_modules` for catalogs). */
function conditionRules(
  globs: readonly string[],
  setup: BuildSetup,
  loaders: Loaders,
  scope?: TurbopackCondition,
) {
  const catalogs = { path: pathPattern(globs) };
  const within = (first: TurbopackCondition, ...rest: TurbopackCondition[]): TurbopackCondition => {
    if (scope !== undefined) return { all: [scope, first, ...rest] };
    return rest.length === 0 ? first : { all: [first, ...rest] };
  };
  const rules: [string, object][] = [
    [
      "*",
      {
        condition: within({ not: "foreign" }, { not: { path: JSON_PATH_RE } }, catalogs),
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
  return rules;
}

/**
 * Next 16+ rules: one set for every compilation, or with `precompile: "client"` one set for the
 * browser (precompiled) and one for the server (checked only, the parser kept).
 */
function conditionRuleSets(globs: readonly string[], setup: BuildSetup, loaders: NextLoaders) {
  if (loaders.server === undefined) return conditionRules(globs, setup, loaders.client);
  return [
    ...conditionRules(globs, setup, loaders.client, "browser"),
    ...conditionRules(globs, setup, loaders.server, { not: "browser" }),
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

function turbopackConfig(
  turbopack: TurbopackLike,
  setup: BuildSetup,
  loaders: NextLoaders,
): TurbopackLike {
  const globs = catalogGlobs(setup.config);
  const major = nextMajor(setup.root);
  const rules: Record<string, unknown> = { ...turbopack.rules };
  // Next 15 has no rule conditions: every compilation is precompiled there.
  const next15 = major !== undefined && major < 16;
  const ours = next15
    ? globRules(globs, setup, loaders.client)
    : conditionRuleSets(globs, setup, loaders);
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

function addWebpackRules(out: WebpackConfigLike, setup: BuildSetup, loaders: Loaders): void {
  const { config, root, workspaceRoot } = setup;
  out.module ??= {};
  out.module.rules ??= [];
  out.module.rules.push({
    test: (file: string) => !file.endsWith(".json") && isPrecompileTarget(file, setup),
    enforce: "pre",
    use: [loaders.catalog],
  });
  if (loaders.json !== undefined) {
    out.module.rules.push({
      test: (file: string) =>
        file.endsWith(".json") && isCatalogModule(file, config, root, workspaceRoot),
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
}

/** Whether a webpack compilation is one of Next's server compilations (`context.isServer`). */
const isServerCompilation = (context: unknown): boolean =>
  typeof context === "object" && context !== null && Reflect.get(context, "isServer") === true;

function webpackFor(
  userWebpack: NextConfigLike["webpack"],
  setup: BuildSetup,
  loaders: NextLoaders,
) {
  const webpack: WebpackFn = (webpackConfig, webpackContext) => {
    const returned: unknown =
      typeof userWebpack === "function"
        ? Reflect.apply(userWebpack, undefined, [webpackConfig, webpackContext])
        : webpackConfig;
    const out = isWebpackConfig(returned) ? returned : webpackConfig;
    const server = isServerCompilation(webpackContext) ? loaders.server : undefined;
    addWebpackRules(out, setup, server ?? loaders.client);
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

function loadersOf(setup: BuildSetup, options: TypedintlBuildOptions, register: boolean): Loaders {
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
  };
}

function loadersFor(setup: BuildSetup, options: TypedintlBuildOptions): NextLoaders {
  const client = loadersOf(setup, options, setup.precompile);
  const clientOnly = setup.precompile && options.precompile === "client";
  return { client, server: clientOnly ? loadersOf(setup, options, false) : undefined };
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
    return {
      ...base,
      webpack: webpackFor(like.webpack, setup, loaders),
      turbopack: turbopackConfig(like.turbopack ?? {}, setup, loaders),
    };
  };
}
