import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PluginOption, ViteDevServer } from "vite";
import { afterAll } from "vitest";
import { typedintl, type TypedintlPluginOptions } from "../../src/plugins/vite.js";

// Real `vite build`s of the namespace fixtures (a namespace is its catalog module), for the
// plugin's build tests: app builds (not library builds, which keep entry signatures and so skip
// the words grouping), run in Node afterwards.

export const fixtures = fileURLToPath(new URL("../fixtures/", import.meta.url));

// A built client bundle fetches its words files from beside its chunks. Run in Node, those are
// `file:` URLs, which Node's `fetch` does not read: answer them from disk, as a web server would.
const fetchOverHttp = globalThis.fetch;
/** The `file:` URLs fetched since the last {@link takeFetched}, in order. */
const fetched: string[] = [];
globalThis.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith("file:")) return fetchOverHttp(input, init);
  fetched.push(url);
  try {
    return Promise.resolve(
      new Response(readFileSync(fileURLToPath(url)), {
        headers: { "content-type": "application/json" },
      }),
    );
  } catch {
    return Promise.resolve(new Response("", { status: 404 }));
  }
};

/** The words files a built bundle fetched since the last call, by file name. */
export function takeFetched(): string[] {
  return fetched.splice(0).map((url) => path.basename(fileURLToPath(url)));
}
/** The built core: the server builds import it from the output directory. */
export const coreDist = fileURLToPath(
  new URL("../../../typedintl/dist/namespace/index.js", import.meta.url),
);
const created: string[] = [];

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** What a fixture copy leaves out: installed links, caches and build outputs of earlier runs. */
const NOT_COPIED_RE = /[\\/](?:node_modules|\.out-[^\\/]*|\.next)$/u;

/**
 * A copy of a fixture next to it (it resolves the same packages), for a test that edits it. Its
 * name starts `.copy-`: `next dev` with webpack ignores changes under any directory whose name
 * starts `.next` or `.git` (not only `.next/`), so a copy of `next-*` named `.next-…` never rebuilds.
 */
export function fixtureCopy(name: string, tag = ""): string {
  const dir = mkdtempSync(path.join(fixtures, `.copy-${name}-${tag}`));
  created.push(dir);
  cpSync(path.join(fixtures, name), dir, {
    recursive: true,
    filter: (source) => !NOT_COPIED_RE.test(source),
  });
  return dir;
}

/**
 * Makes a fixture a large app: `count` more namespaces (`src/locales/en/pad<n>.ts`) that nothing
 * imports. A client build of an app that lists at least 100 names the words files of its lazy
 * pages in its entry, in place of their namespaces.
 */
export function padNamespaces(root: string, count = 100): void {
  for (let at = 0; at < count; at++) {
    writeFileSync(
      path.join(root, `src/locales/en/pad${at}.ts`),
      'import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages({ pad: "Pad" });\n',
    );
  }
}

/**
 * Links a workspace package into an app's `node_modules`, as a package manager links a workspace
 * dependency (a junction on Windows: no privilege needed).
 */
export function linkPackage(app: string, name: string, target: string): void {
  const link = path.join(app, "node_modules", name);
  mkdirSync(path.dirname(link), { recursive: true });
  rmSync(link, { recursive: true, force: true });
  symlinkSync(target, link, "junction");
}

/** A copy of the Vite workspace fixture whose app links the copy's own kit package. */
export function workspaceCopy(name = "vite-ns-workspace"): string {
  const top = fixtureCopy(name);
  linkPackage(path.join(top, "apps/web"), "@fixture/kit", path.join(top, "packages/kit"));
  return top;
}

/** The Vite majors the plugin supports: the workspace's own, and the two older ones as aliases. */
export type ViteName = "vite" | "vite6" | "vite7" | "vite83";

/** What the tests use of a Vite module, whatever its major. */
interface ViteLike {
  build(this: void, config: object): Promise<unknown>;
  createLogger(this: void, level: "warn"): object;
  readonly version: string;
}

const isVite = (value: unknown): value is ViteLike =>
  typeof value === "object" && value !== null && "build" in value && "createLogger" in value;

export async function loadVite(name: ViteName): Promise<ViteLike> {
  const vite: unknown = await import(name);
  if (!isVite(vite)) throw new TypeError(`${name} is not Vite`);
  return vite;
}

/** What the tests use of a Vite module to serve: the types are the newest major's. */
interface ServeVite {
  createServer(this: void, config: object): Promise<ViteDevServer>;
}

const isServeVite = (value: unknown): value is ServeVite =>
  typeof value === "object" && value !== null && "createServer" in value;

const servers: ViteDevServer[] = [];

/** Closes the dev servers `serveApp` started (after each test, or after the file). */
export async function closeServers(): Promise<void> {
  await Promise.all(servers.splice(0).map((server) => server.close()));
}

afterAll(closeServers, 120_000);

export interface ServeOptions {
  /** The public base path the app is served under (Vite's `base`). */
  readonly base?: string | undefined;
  /** Receives each error the server logs (its log level is otherwise silent). */
  readonly onError?: ((message: string) => void) | undefined;
  /** Hot updates on (a noop socket): a language file edit then sends an update. */
  readonly hmr?: boolean | undefined;
  /** The typedintl plugin's options. */
  readonly plugin?: TypedintlPluginOptions | undefined;
  /** More plugins after typedintl's. */
  readonly plugins?: readonly PluginOption[] | undefined;
}

/**
 * A Vite dev server (middleware mode, no socket) of `root` with the plugin, closed after the file.
 * Its client transforms and `ssrLoadModule` are what `vite dev` serves. No file watcher: a test
 * emits the watcher events of the files it writes (a real one also reports the fixture copy's
 * own files, written just before it started, at a time no test controls).
 */
export async function serveApp(
  name: ViteName,
  root: string,
  options: ServeOptions = {},
): Promise<ViteDevServer> {
  const vite: unknown = await import(name);
  if (!isServeVite(vite)) throw new TypeError(`${name} is not Vite`);
  const server = await vite.createServer({
    root,
    configFile: false,
    logLevel: options.onError === undefined ? "silent" : "error",
    ...(options.base === undefined ? {} : { base: options.base }),
    ...(options.onError === undefined ? {} : { customLogger: errorLogger(options.onError) }),
    appType: "custom",
    // No dependency pre-bundling: the tests transform and run the app's own modules, and Vite 6
    // can keep a browser transform waiting on a discovery run that nothing requests the end of.
    optimizeDeps: { noDiscovery: true },
    server: {
      middlewareMode: true,
      ws: false,
      watch: null,
      ...(options.hmr === true ? {} : { hmr: false }),
    },
    plugins: [typedintl(options.plugin), ...(options.plugins ?? [])],
  });
  servers.push(server);
  return server;
}

const ignore = (): void => undefined;

/** A Vite logger that hands its errors to `onError` and drops everything else. */
function errorLogger(onError: (message: string) => void): object {
  return {
    hasWarned: false,
    info: ignore,
    warn: ignore,
    warnOnce: ignore,
    error: (message: string) => {
      onError(message);
    },
    clearScreen: ignore,
    hasErrorLogged: () => false,
  };
}

/** The id and loaders of a namespace handle (see the fixtures' `namespaceInfo`). */
export interface NamespaceInfo {
  readonly id: string;
  readonly locales: readonly string[];
}

const HANDLE = Symbol.for("typedintl.namespace");
const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/**
 * What an import of a namespace module became: its id and the locales it has a loader for.
 * Without a plugin it is the default locale's words: an id `#<n>` and no loaders.
 */
export function namespaceInfo(value: unknown): NamespaceInfo | undefined {
  const state: unknown = isObject(value) ? Reflect.get(value, HANDLE) : undefined;
  if (!isObject(state)) return undefined;
  const id: unknown = Reflect.get(state, "id");
  const loaders: unknown = Reflect.get(state, "loaders");
  return {
    id: typeof id === "string" ? id : "",
    locales: isObject(loaders) ? Object.keys(loaders).toSorted() : [],
  };
}

/** `namespaceInfo` of each entry of a record a fixture put on `globalThis[name]`. */
export function namespacesOn(name: string): Record<string, NamespaceInfo | undefined> {
  const found: unknown = Reflect.get(globalThis, name);
  if (!isObject(found)) throw new TypeError(`nothing on globalThis.${name}`);
  return Object.fromEntries(
    Object.entries(found).map(([key, value]) => [key, namespaceInfo(value)]),
  );
}

export interface AppBuildOptions {
  /** The output directory's name, under the fixture's top directory. */
  readonly name: string;
  readonly vite?: ViteName | undefined;
  /** The entry, relative to `root`. @default "src/main.ts" */
  readonly entry?: string | undefined;
  /** Build the entry as a library (`build.lib`: entry signatures kept strictly). */
  readonly lib?: boolean | undefined;
  /** Build the entry for the server (`build.ssr`). */
  readonly ssr?: boolean | undefined;
  /** More `build.rollupOptions.output` (an app's own `manualChunks`). */
  readonly output?: Readonly<Record<string, unknown>> | undefined;
  readonly plugin?: TypedintlPluginOptions | undefined;
  /** `build.target` (Vite's default when unset). */
  readonly target?: string | undefined;
  /** `build.sourcemap`. */
  readonly sourcemap?: boolean | undefined;
  /** `build.minify`. @default false */
  readonly minify?: boolean | undefined;
  /** Vite's `base`. @default "/" */
  readonly base?: string | undefined;
  /** A server build that holds its packages too (`ssr.noExternal`), as one for a Worker does. */
  readonly bundled?: boolean | undefined;
  /** Vite's `experimental.renderBuiltUrl`. */
  readonly renderBuiltUrl?: ((file: string) => string | { relative: true } | undefined) | undefined;
  /** Vite's `resolve.alias` (a package the fixture stubs). */
  readonly alias?: Readonly<Record<string, string>> | undefined;
  /** More plugins after typedintl's. */
  readonly plugins?: readonly PluginOption[] | undefined;
  /** Vite's `build.modulePreload`: on, an `import()` goes through Vite's preload helper. @default false */
  readonly modulePreload?: boolean | undefined;
}

export interface AppBuild {
  readonly outDir: string;
  /** Every JavaScript and JSON file of the output, by its path under `outDir` (`/` separated). */
  readonly files: ReadonlyMap<string, string>;
  readonly warnings: readonly string[];
  /** Vite's cache folder of the build, where a client build hands its chunk map over. */
  readonly cacheDir: string;
}

/** The `build` options of a library or server build (an app build has none). */
function modeOf(options: AppBuildOptions, entry: string): Record<string, unknown> {
  if (options.lib === true) {
    return { lib: { entry, formats: ["es"], fileName: path.parse(entry).name } };
  }
  return options.ssr === true ? { ssr: entry } : {};
}

/**
 * Build `root` with the plugin. The output goes to `.out-<name>` in the fixture's top directory
 * (`top`, for a workspace whose app is deeper), with the entry at `<entry name>.js` and the
 * chunks under `assets/`. No module preload: the client bundle then runs in Node, without a
 * `document`.
 */
export async function buildApp(
  root: string,
  options: AppBuildOptions,
  top = root,
): Promise<AppBuild> {
  const vite = await loadVite(options.vite ?? "vite");
  const outDir = path.join(top, `.out-${options.name}`);
  created.push(outDir);
  const entry = path.join(root, options.entry ?? "src/main.ts");
  const warnings: string[] = [];
  const collect = (message: string): void => {
    warnings.push(message);
  };
  const output = { entryFileNames: "[name].js", ...options.output };
  let cacheDir = "";
  const resolved = {
    name: "test:cache-dir",
    configResolved(config: { readonly cacheDir: string }): void {
      ({ cacheDir } = config);
    },
  };
  await vite.build({
    root,
    base: options.base ?? "/",
    configFile: false,
    logLevel: "warn",
    customLogger: { ...vite.createLogger("warn"), warn: collect, warnOnce: collect },
    plugins: [
      typedintl({ precompile: true, ...options.plugin }),
      resolved,
      ...(options.plugins ?? []),
    ],
    ...(options.bundled === true ? { ssr: { noExternal: true, target: "webworker" } } : {}),
    ...(options.renderBuiltUrl === undefined
      ? {}
      : { experimental: { renderBuiltUrl: options.renderBuiltUrl } }),
    ...(options.alias === undefined ? {} : { resolve: { alias: { ...options.alias } } }),
    build: {
      outDir,
      emptyOutDir: true,
      minify: options.minify ?? false,
      modulePreload: options.modulePreload ?? false,
      ...(options.target === undefined ? {} : { target: options.target }),
      sourcemap: options.sourcemap ?? false,
      ...modeOf(options, entry),
      // Rollup resolves a relative input from the working directory, not from `root`.
      rollupOptions: { ...(options.lib === true ? {} : { input: entry }), output },
    },
  });
  return { outDir, files: filesOf(outDir), warnings, cacheDir };
}

/** The scripts of a build, by their path in `outDir`. */
function filesOf(outDir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of readdirSync(outDir, { recursive: true, encoding: "utf8" })) {
    if (!name.endsWith(".js") && !name.endsWith(".json")) continue;
    files.set(name.replaceAll("\\", "/"), readFileSync(path.join(outDir, name), "utf8"));
  }
  return files;
}

/** What the tests use of the watcher `vite build --watch` returns. */
interface BuildWatcher {
  on(event: "event", listener: (event: WatchEvent) => void): unknown;
  on(event: "change", listener: (file: string) => void): unknown;
  close(): Promise<void>;
}

interface WatchEvent {
  readonly code: string;
  readonly error?: unknown;
  readonly result?: { close(): Promise<void> } | null;
}

const isWatcher = (value: unknown): value is BuildWatcher =>
  typeof value === "object" && value !== null && "on" in value && "close" in value;

const watchers: BuildWatcher[] = [];

/** Closes the watchers `watchApp` started. */
export async function closeWatchers(): Promise<void> {
  await Promise.all(watchers.splice(0).map((watcher) => watcher.close()));
}

/** How long an edit may go unreported before it is made again. */
const EDIT_AGAIN_MS = 1000;

/** A call of {@link watchApp}'s result that waits for its build. */
interface Waiting {
  /** Whether its build is the next to start, has started, or (`edit`) its edit is not reported. */
  at: "edit" | "start" | "end";
  readonly file: string | undefined;
  readonly resolve: (built: AppBuild) => void;
  readonly reject: (error: Error) => void;
}

/**
 * `vite build --watch` of the client entry of `root`. The result gives the first build, and then,
 * for each `edit` of `file`, the first build that starts after the watcher reported that file.
 *
 * A build ends before its watcher has surely attached to the files (it does not say when), and an
 * edit made in between is never reported. So `edit` runs again until the watcher reports `file`:
 * it must be safe to repeat. A removed file has no second removal to report: edit that file first.
 */
export async function watchApp(
  root: string,
  options: Pick<AppBuildOptions, "name" | "vite" | "entry">,
): Promise<(edit?: () => void, file?: string) => Promise<AppBuild>> {
  const vite = await loadVite(options.vite ?? "vite");
  const outDir = path.join(root, `.out-${options.name}`);
  created.push(outDir);
  /** The warnings of the build running (each build starts its own list). */
  let warnings: string[] = [];
  const collect = (message: string): void => {
    warnings.push(message);
  };
  const watcher = await vite.build({
    root,
    base: "/",
    configFile: false,
    logLevel: "warn",
    customLogger: { ...vite.createLogger("warn"), warn: collect, warnOnce: collect },
    plugins: [typedintl({ precompile: true })],
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      modulePreload: false,
      watch: {},
      rollupOptions: {
        input: path.join(root, options.entry ?? "src/main.ts"),
        output: { entryFileNames: "[name].js" },
      },
    },
  });
  if (!isWatcher(watcher)) throw new TypeError("no watcher");
  watchers.push(watcher);
  let builds = 0;
  const built = (): AppBuild => {
    // A folder of its own: Node.js runs a module of one path once.
    builds += 1;
    const dir = `${outDir}-${builds}`;
    created.push(dir);
    cpSync(outDir, dir, { recursive: true });
    return { outDir: dir, files: filesOf(dir), warnings, cacheDir: "" };
  };
  let waiting: Waiting | undefined;
  const build = (at: Waiting["at"], file?: string): Promise<AppBuild> =>
    new Promise((resolve, reject) => {
      waiting = { at, file, resolve, reject };
    });
  watcher.on("change", (file) => {
    if (waiting?.at === "edit" && path.resolve(file) === waiting.file) waiting.at = "start";
  });
  watcher.on("event", ({ code, error, result }) => {
    void result?.close();
    if (code === "START") warnings = [];
    if (code === "START" && waiting?.at === "start") waiting.at = "end";
    if ((code !== "END" && code !== "ERROR") || waiting?.at !== "end") return;
    const { resolve, reject } = waiting;
    waiting = undefined;
    if (code === "ERROR") reject(new Error("The build failed", { cause: error }));
    // Copied here: the next build, which empties the folder, starts after this listener.
    else resolve(built());
  });
  // The first build may have started already.
  const first = build("end");
  return async (edit, file) => {
    if (edit === undefined || file === undefined) return first;
    const run = build("edit", path.resolve(file));
    edit();
    const again = setInterval(() => {
      if (waiting?.at === "edit") edit();
    }, EDIT_AGAIN_MS);
    try {
      return await run;
    } finally {
      clearInterval(again);
    }
  };
}

/** The files of a build whose path matches `re`. */
export const filesMatching = (run: AppBuild, re: RegExp): string[] =>
  [...run.files.keys()].filter((name) => re.test(name)).toSorted();

/** The files of a build that contain `text`. */
export const filesWith = (run: AppBuild, text: string): string[] =>
  [...run.files].filter(([, code]) => code.includes(text)).map(([name]) => name);

/** Words files of one locale (`assets/typedintl-<locale>-<hash>.json`). */
export const wordsFileRe = (locale: string): RegExp =>
  new RegExp(String.raw`^assets/typedintl-${locale}-[\da-f]{8}\.json$`, "u");

/**
 * The lists of words files a large app's build names (see `padNamespaces`): the lists' own chunk
 * holds them, and the entry a list's place (`group("0")`).
 */
export function listsOf(run: AppBuild): string[] {
  for (const code of run.files.values()) {
    const found = /["`]((?:typedintl-\*-[\da-f,]+\|?)*)["`]\.split\(["`]\|["`]\)/u.exec(code);
    if (found !== null) return (found[1] ?? "").split("|");
  }
  return [];
}

/** The group of a words file: the hash in its name, the same for every locale of the group. */
export const groupOf = (file: string): string =>
  /typedintl-[A-Za-z-]+-([\da-f]{8})\.json/u.exec(file)?.[1] ?? "";

/** Words chunks of one locale, of a build whose words stay code (`assets/typedintl-de-<group>-<hash>.js`). */
export const wordsChunkRe = (locale: string): RegExp =>
  new RegExp(String.raw`^assets/typedintl-${locale}-[\da-f]{6}-[\w-]+\.js$`, "u");

/** The specifiers a built file imports statically (`import ... from "x"`, `import "x"`). */
export function staticImportsOf(code: string): string[] {
  const re = /^\s*(?:import|export)\s*(?:[^"'()]*?\bfrom\s*)?["']([^"']+)["']/gmu;
  return [...code.matchAll(re)].map((match) => match[1] ?? "");
}

/** Any words file, of any locale. */
const ANY_WORDS_RE = /(?:^|\/)typedintl-[A-Za-z-]+-[\da-f]{8}\.json$/u;

/**
 * What breaks "the words are files, never code": no words file at all, a words file that is not
 * `{ w: ... }` JSON, or a script that is a words chunk. Empty when nothing does.
 */
export function wordsFileProblems(run: AppBuild): string[] {
  const words = [...run.files.keys()].filter((file) => ANY_WORDS_RE.test(file));
  const problems = words.length === 0 ? ["no words file"] : [];
  for (const file of words) {
    try {
      const parsed: unknown = JSON.parse(run.files.get(file) ?? "");
      if (typeof parsed !== "object" || parsed === null || !("w" in parsed)) {
        problems.push(`${file} holds no words`);
      }
    } catch {
      problems.push(`${file} is not JSON`);
    }
  }
  for (const file of run.files.keys()) {
    if (file.endsWith(".js") && /(?:^|\/)typedintl-/u.test(file)) problems.push(`${file} is code`);
  }
  return problems;
}

/**
 * Run a built app's entry in Node and return what it put on `globalThis[name]` (an app build
 * keeps no exports of its entry, so the fixtures hand their renderer over that way).
 */
export async function runBuilt(run: AppBuild, entry: string, name: string): Promise<unknown> {
  const file = path.join(run.outDir, entry);
  if (!existsSync(file)) throw new Error(`no ${entry} in ${run.outDir}`);
  Reflect.deleteProperty(globalThis, name);
  // No query on the URL: the chunks import the entry by its plain URL, and a second copy of it
  // would be a second app.
  await import(pathToFileURL(file).href);
  const value: unknown = Reflect.get(globalThis, name);
  Reflect.deleteProperty(globalThis, name);
  return value;
}

/** What the fixtures' renderers are: a locale (and a page) in, the rendered words out. */
export type Render = (locale: "en" | "de", page?: string) => Promise<string>;

export const isRender = (value: unknown): value is Render => typeof value === "function";

/** Pages of the many-namespace app: each a lazy module with a namespace of its own. */
export const PAGES = 40;
/** Namespaces only the entry uses: loaded when the app starts, never with a lazy page. */
export const STARTUP = 3;
/** Pages whose source-language words the entry reads itself, with `routes`. */
export const ROUTED = 10;

/** The fixture with a lazy page per namespace, and `STARTUP` namespaces the entry reads itself. */
export function manyNamespaces(
  options: {
    readonly big?: boolean;
    readonly common?: boolean;
    readonly routes?: boolean;
    /** In a folder whose name has a space: the bundlers print its path in their warnings. */
    readonly spaced?: boolean;
  } = {},
): string {
  const root = fixtureCopy("vite-ns-app", options.spaced === true ? "my app " : "");
  const src = path.join(root, "src");
  mkdirSync(path.join(src, "pages"), { recursive: true });
  writeFileSync(path.join(src, "shared.ts"), 'export const shared = "shared";\n');
  const pages = Array.from({ length: PAGES }, (_, at) => `page${at}`);
  const startup = Array.from({ length: STARTUP }, (_, at) => `boot${at}`);
  for (const locale of ["en", "de"]) {
    for (const name of [...pages, ...startup, ...(options.common === true ? ["common"] : [])]) {
      const filler =
        options.big === true && name === "page0" ? `, filler: "${"x".repeat(8 * 1024)}"` : "";
      writeFileSync(
        path.join(src, "locales", locale, `${name}.ts`),
        [
          'import { defineMessages } from "@typedintl/core";',
          'import { shared } from "../../shared";',
          `export default defineMessages({ title: "${name} ${locale}", kept: shared${filler} });`,
        ].join("\n"),
      );
    }
  }
  for (const name of pages) {
    writeFileSync(
      path.join(src, "pages", `${name}.ts`),
      [
        `import ns from "#locales/${name}";`,
        ...(options.common === true ? ['import common from "#locales/common";'] : []),
        'import { i18n } from "../i18n";',
        "export async function render(): Promise<string> {",
        ...(options.common === true ? ["  await i18n.intl.loadNamespace(common);"] : []),
        "  await i18n.intl.loadNamespace(ns);",
        '  return i18n.intl.t.scope(ns)("title");',
        "}",
      ].join("\n"),
    );
  }
  writeFileSync(
    path.join(src, "main.ts"),
    [
      ...startup.map((name) => `import ${name} from "#locales/${name}";`),
      // The entry reads each page's source-language words itself, as a file-routed app's route
      // loaders do: they are reached statically from it and by the namespaces' own loaders.
      ...(options.routes === true
        ? [
            ...pages
              .slice(0, ROUTED)
              .map(
                (name) =>
                  `import * as ${name}Words from "./locales/en/${name}.ts?typedintl-words";`,
              ),
            `(globalThis as Record<string, unknown>)["sourceWords"] = [${pages
              .slice(0, ROUTED)
              .map((name) => `${name}Words`)
              .join(", ")}];`,
          ]
        : []),
      ...(options.common === true ? ['import common from "#locales/common";'] : []),
      'import { i18n } from "./i18n";',
      `const pages = { ${pages.map((name) => `${name}: () => import("./pages/${name}")`).join(", ")} };`,
      `const boot = [${startup.join(", ")}];`,
      "async function render(locale: 'en' | 'de', page: string): Promise<string> {",
      "  await i18n.intl.setLocale(locale);",
      ...(options.common === true ? ["  await i18n.intl.loadNamespace(common);"] : []),
      "  await Promise.all(boot.map((ns) => i18n.intl.loadNamespace(ns)));",
      "  const start = boot.map((ns) => i18n.intl.t.scope(ns)('title')).join(',');",
      "  const load = pages[page as keyof typeof pages];",
      "  return `${start} | ${await (await load()).render()}`;",
      "}",
      "globalThis.renderPage = render as never;",
    ].join("\n"),
  );
  return root;
}

/** The specifiers a script imports statically, minified or not (`import x from"./a.js"`, `export{x}from"./a.js"`). */
function staticChunkImports(code: string): string[] {
  const re = /(?:^|[;}\n])\s*(?:import|export)\s*(?:[^"'`()]*?\bfrom\s*)?["'`]([^"'`]+)["'`]/gu;
  return [...code.matchAll(re)].map((match) => match[1] ?? "");
}

/** The chunks a script imports, and theirs, as the browser loads them with it. */
export function startupClosure(files: ReadonlyMap<string, string>, entry: string): Set<string> {
  const seen = new Set([entry]);
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() ?? "";
    for (const specifier of staticChunkImports(files.get(file) ?? "")) {
      const target = path.posix.join(path.posix.dirname(file), specifier);
      if (!files.has(target) || seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  return seen;
}

/**
 * The scripts that statically import a script that imports them back, through any number of
 * scripts: one of the two then runs before what it imports.
 */
export function staticCycles(files: ReadonlyMap<string, string>): string[] {
  const scripts = [...files.keys()].filter((file) => file.endsWith(".js"));
  return scripts.filter((file) => {
    const seen = new Set<string>();
    const queue = [file];
    while (queue.length > 0) {
      const from = queue.pop() ?? "";
      for (const specifier of staticChunkImports(files.get(from) ?? "")) {
        const target = path.posix.join(path.posix.dirname(from), specifier);
        if (target === file) return true;
        if (!files.has(target) || seen.has(target)) continue;
        seen.add(target);
        queue.push(target);
      }
    }
    return false;
  });
}

/** Lazy modules of the routed app: pages (some loaded by the entry, the rest by other pages). */
export const ROUTES = 60;
/** Modules several pages share, each reading namespaces. */
export const SHARED = 6;
/** Namespaces of the routed app. */
export const ROUTED_NAMESPACES = 60;
/** The pages the entry itself loads (the rest are loaded by other pages). */
export const ENTRY_PAGES = 40;

/** The pages of the routed app the entry loads. */
export const ROUTED_PAGES = Array.from({ length: ENTRY_PAGES }, (_, at) => `page${at}`);

/** A small deterministic generator: the same app on every run. */
function sequence(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return Math.floor((state / 4_294_967_296) * limit);
  };
}

/** A module that reads `own` namespaces, imports `parts`, and loads `lazy` modules. */
function moduleCode(
  own: readonly string[],
  parts: readonly string[],
  lazy: readonly string[],
): string {
  return [
    ...own.map((name, at) => `import ns${at} from "#locales/${name}";`),
    ...parts.map((part, at) => `import * as part${at} from "../shared/${part}";`),
    'import { i18n } from "../i18n";',
    "export async function render(): Promise<string> {",
    ...own.map((_, at) => `  await i18n.intl.loadNamespace(ns${at});`),
    `  const words = [${own.map((_, at) => `i18n.intl.t.scope(ns${at})("title")`).join(", ")}];`,
    ...parts.map((_, at) => `  words.push(await part${at}.render());`),
    ...lazy.map((name) => `  words.push(await (await import("./${name}")).render());`),
    '  return words.join(" + ");',
    "}",
  ].join("\n");
}

/**
 * An app shaped like a TanStack Start one: a route tree in the entry whose components are
 * code-split (`() => import("./pages/<name>")`, hoisted with their namespaces), pages that load
 * further lazy pages, components shared by several pages, and namespaces read at every level (the
 * same namespace is read by pages, shared components, and the entry's preloads). Pseudo-random
 * but fixed. Every third namespace has words that stay code.
 */
export function routedApp(seed = 7): string {
  const root = fixtureCopy("vite-ns-app");
  const src = path.join(root, "src");
  for (const folder of ["pages", "shared"]) mkdirSync(path.join(src, folder), { recursive: true });
  const next = sequence(seed);
  const names = Array.from({ length: ROUTED_NAMESPACES }, (_, at) => `ns${at}`);
  writeFileSync(path.join(src, "shared.ts"), 'export const shared = "shared";\n');
  for (const locale of ["en", "de"]) {
    for (const name of [...names, "layout"]) {
      const code = names.indexOf(name) % 3 === 0;
      writeFileSync(
        path.join(src, "locales", locale, `${name}.ts`),
        [
          'import { defineMessages } from "@typedintl/core";',
          ...(code ? ['import { shared } from "../../shared";'] : []),
          `export default defineMessages({ title: "${name} ${locale}"${code ? ", kept: shared" : ""} });`,
        ].join("\n"),
      );
    }
  }
  const pick = (count: number, pool: readonly string[]): string[] => [
    ...new Set(Array.from({ length: count }, () => pool[next(pool.length)] ?? "")),
  ];
  const shared = Array.from({ length: SHARED }, (_, at) => `part${at}`);
  const pages = Array.from({ length: ROUTES }, (_, at) => `page${at}`);
  for (const part of shared) {
    writeFileSync(path.join(src, "shared", `${part}.ts`), moduleCode(pick(2, names), [], []));
  }
  pages.forEach((page, at) => {
    // A page loads pages after it, so no page loads itself.
    const later = pages.slice(at + 1);
    const lazy = later.length > 0 && next(10) < 7 ? pick(next(3), later) : [];
    const parts = next(2) === 0 ? [] : pick(next(2) + 1, shared);
    writeFileSync(path.join(src, "pages", `${page}.ts`), moduleCode(pick(2, names), parts, lazy));
  });
  writeFileSync(
    path.join(src, "main.ts"),
    [
      'import layout from "#locales/layout";',
      'import { i18n } from "./i18n";',
      // The route tree: each component is split off with a dynamic import, as the router's
      // bundler plugin writes it.
      "const lazyComponent = <T,>(load: () => Promise<T>) => load;",
      "const tree = {",
      ...pages
        .slice(0, ENTRY_PAGES)
        .map((name) => `  ${name}: { component: lazyComponent(() => import("./pages/${name}")) },`),
      "};",
      "async function render(locale: 'en' | 'de', page: string): Promise<string> {",
      "  await i18n.intl.setLocale(locale);",
      "  await i18n.intl.loadNamespace(layout);",
      "  const route = tree[page as keyof typeof tree];",
      "  return `${i18n.intl.t.scope(layout)('title')} | ${await (await route.component()).render()}`;",
      "}",
      "globalThis.renderPage = render as never;",
    ].join("\n"),
  );
  return root;
}
