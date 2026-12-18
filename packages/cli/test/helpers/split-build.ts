import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, expect } from "vitest";
import { isNamespaceChunks, type NamespaceChunks } from "../../src/plugins/namespace-chunks.js";
import { typedintl, type TypedintlPluginOptions } from "../../src/plugins/vite.js";

// Builds of the split-namespace fixture with the plugin, for the plugin's build tests.

const fixture = fileURLToPath(new URL("../fixtures/vite-split-app/", import.meta.url));
export const typedintlDist = fileURLToPath(
  new URL("../../../typedintl/dist/split/chunks/index.js", import.meta.url),
);
export const EMPTY: NamespaceChunks = { base: "/", files: [], locales: {} };
const created: string[] = [];

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

/** A copy of the fixture next to it (so it resolves the same packages), with its own root. */
export function fixtureCopy(): string {
  const dir = mkdtempSync(path.join(path.dirname(fixture), ".split-"));
  created.push(dir);
  cpSync(fixture, dir, { recursive: true });
  return dir;
}

/** The Vite majors the plugin supports: the workspace's own, and the two older ones as aliases. */
export type ViteName = "vite" | "vite6" | "vite7";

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

export interface BuildOptions {
  readonly mode: "client" | "ssr";
  /** A file of `src/`, without its extension. */
  readonly entry?: string;
  readonly base?: string;
  readonly vite?: ViteName;
  readonly plugin?: TypedintlPluginOptions;
  /** `build.rollupOptions.output` (chunk groups). */
  readonly output?: Readonly<Record<string, unknown>>;
}

export interface BuildRun {
  readonly outDir: string;
  readonly entry: string;
  readonly warnings: readonly string[];
}

export async function buildFixture(root: string, options: BuildOptions): Promise<BuildRun> {
  const { mode, entry = "entry", base = "/" } = options;
  const vite = await loadVite(options.vite ?? "vite");
  const outDir = path.join(root, `.out-${mode}`);
  const warnings: string[] = [];
  const file = `src/${entry}.ts`;
  await vite.build({
    root,
    base,
    configFile: false,
    logLevel: "warn",
    customLogger: {
      ...vite.createLogger("warn"),
      warn: (message: string) => {
        warnings.push(message);
      },
      warnOnce: (message: string) => {
        warnings.push(message);
      },
    },
    plugins: [typedintl(options.plugin)],
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      ...(options.output === undefined ? {} : { rollupOptions: { output: options.output } }),
      ...(mode === "ssr"
        ? { ssr: file }
        : { lib: { entry: file, formats: ["es"], fileName: entry } }),
    },
  });
  return { outDir, entry, warnings };
}

/** The server build of a root whose client build went to `.out-client`. */
export const buildServer = (
  root: string,
  options: Omit<BuildOptions, "mode"> = {},
): Promise<BuildRun> =>
  buildFixture(root, {
    ...options,
    mode: "ssr",
    plugin: { clientOutDir: ".out-client", ...options.plugin },
  });

interface ChunksModule {
  readonly namespaceChunks: NamespaceChunks;
  readonly namespacePreloadLinks: (
    namespaces: Readonly<Record<string, readonly string[]>>,
  ) => { readonly rel: string; readonly href: string }[];
}

const isChunksModule = (value: unknown): value is ChunksModule =>
  typeof value === "object" &&
  value !== null &&
  "namespaceChunks" in value &&
  isNamespaceChunks(value.namespaceChunks) &&
  "namespacePreloadLinks" in value &&
  typeof value.namespacePreloadLinks === "function";

export function entryFile(run: BuildRun): string {
  const file = readdirSync(run.outDir).find((name) =>
    [`${run.entry}.js`, `${run.entry}.mjs`].includes(name),
  );
  if (file === undefined) throw new Error(`no ${run.entry} in ${run.outDir}`);
  return file;
}

let imports = 0;

/** The exports of a built entry. */
export async function exportsOf(run: BuildRun): Promise<ChunksModule> {
  // A root is built more than once: the query keeps Node from answering with the earlier module.
  const url = `${pathToFileURL(path.join(run.outDir, entryFile(run))).href}?run=${++imports}`;
  const mod: unknown = await import(url);
  if (!isChunksModule(mod)) throw new TypeError("the bundle does not export the chunks module");
  return mod;
}

const STATIC_IMPORT_RE = /(?:^|\n)\s*(?:import|export)\b[^"'()]*?["'](\.{1,2}\/[^"']+)["']/gu;

/** `files` of a build and everything they import statically. */
function withImports(outDir: string, files: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = readFileSync(path.join(outDir, file), "utf8");
    for (const match of code.matchAll(STATIC_IMPORT_RE)) {
      visit(path.posix.join(path.posix.dirname(file), match[1] ?? ""));
    }
  };
  for (const file of files) visit(file);
  return seen;
}

export const filesOf = (chunks: NamespaceChunks, locale: string, namespace: string): string[] =>
  (chunks.locales[locale]?.[namespace] ?? []).map((index) => chunks.files[index] ?? "");

/**
 * Checks a chunk map against the client build it describes: every file is real, the first file
 * of a namespace is its own chunk, and every chunk a listed chunk imports is listed with it or
 * loads with the entry anyway.
 */
export function expectRealChunks(client: BuildRun, chunks: NamespaceChunks): void {
  for (const file of chunks.files) expect(existsSync(path.join(client.outDir, file))).toBe(true);
  const read = (file: string): string => readFileSync(path.join(client.outDir, file), "utf8");
  expect(read(filesOf(chunks, "de", "pages.checkout")[0] ?? "")).toContain("Zur Kasse");
  expect(read(filesOf(chunks, "en", "common")[0] ?? "")).toContain("Hello, ");
  const initial = withImports(client.outDir, [entryFile(client)]);
  for (const [locale, modules] of Object.entries(chunks.locales)) {
    for (const namespace of Object.keys(modules)) {
      const listed = filesOf(chunks, locale, namespace);
      expect(listed.length).toBeGreaterThan(0);
      for (const needed of withImports(client.outDir, listed)) {
        expect(listed.includes(needed) || initial.has(needed)).toBe(true);
      }
      for (const file of listed) expect(initial.has(file)).toBe(false);
    }
  }
}
