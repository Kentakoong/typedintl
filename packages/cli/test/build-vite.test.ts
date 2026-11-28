import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Plugin, ResolvedConfig } from "vite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { typedintl, type TypedintlPluginOptions } from "../src/vite.js";

const fixture = fileURLToPath(new URL("fixtures/vite-app/", import.meta.url));
const jsonFixture = fileURLToPath(new URL("fixtures/vite-json-app/", import.meta.url));
const typedintlDist = fileURLToPath(
  new URL("../../typedintl/dist/syntax/icu/precompiled/index.js", import.meta.url),
);
/** An error kind only the ICU parser contains. */
const PARSER_MARKER = "EXPECT_ARGUMENT_CLOSING_BRACE";
const outDirs: string[] = [];

type BuildMode = "client" | "ssr";

interface BuildRun {
  readonly outDir: string;
  readonly files: Map<string, string>;
}

/** Build a fixture with the plugin; returns the output directory's JS files. */
async function buildFixture(
  mode: BuildMode,
  options: TypedintlPluginOptions,
  root = fixture,
): Promise<BuildRun> {
  const { build } = await import("vite");
  const entry = existsSync(path.join(root, "src/entry.ts")) ? "src/entry.ts" : "src/entry.js";
  const outDir = path.join(root, `.out-${mode}-${outDirs.length}`);
  outDirs.push(outDir);
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [typedintl(options)],
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      ...(mode === "ssr" ? { ssr: entry } : { lib: { entry, formats: ["es"], fileName: "entry" } }),
    },
  });
  const files = new Map<string, string>();
  for (const name of readdirSync(outDir, { recursive: true, encoding: "utf8" })) {
    if (name.endsWith(".js")) files.set(name, readFileSync(path.join(outDir, name), "utf8"));
  }
  return { outDir, files };
}

type Render = (locale: "en" | "de") => Promise<string>;

/** The fixture's `render` export (its type is not visible through a dynamic import). */
const isRender = (value: unknown): value is Render => typeof value === "function";

async function renderFrom(run: BuildRun): Promise<Render> {
  const entry = [...run.files.keys()].find((name) => name.startsWith("entry"));
  if (entry === undefined) throw new Error(`no entry in ${[...run.files.keys()].join(", ")}`);
  const mod: unknown = await import(pathToFileURL(path.join(run.outDir, entry)).href);
  const render: unknown =
    typeof mod === "object" && mod !== null ? Reflect.get(mod, "render") : undefined;
  if (!isRender(render)) throw new TypeError("the bundle does not export render()");
  return render;
}

afterAll(() => {
  for (const dir of outDirs) rmSync(dir, { recursive: true, force: true });
});

/** Matches a packed registration entry for `template`, however the bundler spaces it. */
const registers = (template: string): RegExp =>
  new RegExp(`${JSON.stringify(template).replaceAll(/[$()*+.?[\\\]^{|}]/gu, "\\$&")},\\s*\\[`, "u");

const GERMAN = "Willkommen zurück, Ada | 2 neue Nachrichten | Dein Shop auf einen Blick.";

describe.skipIf(!existsSync(typedintlDist))("typedintl() Vite plugin (vite.build)", () => {
  // Under Vitest the plugin leaves the alias off unless `precompile: true` (see the last test).
  it("client build: no parser, each locale chunk registers its own IR, renders", async () => {
    const run = await buildFixture("client", { precompile: true });
    const all = [...run.files.values()].join("\n");
    expect(all).not.toContain(PARSER_MARKER);
    const deChunk = [...run.files.entries()].find(([, code]) => code.includes("Willkommen zurück"));
    expect(deChunk).toBeDefined();
    const [deName, deCode] = deChunk ?? ["", ""];
    expect(deName.startsWith("entry")).toBe(false); // lazy: its own chunk
    expect(deCode).toMatch(registers("Willkommen zurück, {name}"));
    expect(deCode).not.toContain('"Welcome back, {name}"');
    const entryCode = run.files.get("entry.js") ?? "";
    expect(entryCode).toMatch(registers("Welcome back, {name}"));
    expect(entryCode).not.toMatch(registers("Willkommen zurück, {name}"));
    await expect((await renderFrom(run))("de")).resolves.toBe(GERMAN);
  }, 30_000);

  it("SSR build: aliases the parser away and renders German", async () => {
    const run = await buildFixture("ssr", { precompile: true });
    const all = [...run.files.values()].join("\n");
    expect(all).not.toContain(PARSER_MARKER);
    expect(all).not.toMatch(/from "typedintl\/syntax\/icu"/u);
    const render = await renderFrom(run);
    await expect(render("en")).resolves.toBe(
      "Welcome back, Ada | 2 new messages | Your shop at a glance.",
    );
    await expect(render("de")).resolves.toBe(GERMAN);
  }, 30_000);

  it("JSON catalogs: registered after vite:json, no parser, lazy chunk renders", async () => {
    const run = await buildFixture("client", { precompile: true }, jsonFixture);
    const all = [...run.files.values()].join("\n");
    expect(all).not.toContain(PARSER_MARKER);
    const deChunk = [...run.files.entries()].find(([, code]) => code.includes("Willkommen zurück"));
    expect(deChunk?.[0].startsWith("entry")).toBe(false);
    expect(deChunk?.[1]).toMatch(registers("Willkommen zurück, {name}"));
    await expect((await renderFrom(run))("de")).resolves.toBe(GERMAN);
  }, 30_000);

  it("precompile: false keeps the parser and registers nothing", async () => {
    const run = await buildFixture("client", { precompile: false });
    const all = [...run.files.values()].join("\n");
    expect(all).toContain(PARSER_MARKER);
    expect(all).not.toContain("__typedintl_registerCompiled");
  }, 30_000);

  it("under Vitest, by default: keeps the parser (inline messages format), registers IR", async () => {
    const run = await buildFixture("client", {});
    const all = [...run.files.values()].join("\n");
    expect(all).toContain(PARSER_MARKER);
    expect(all).toMatch(registers("Willkommen zurück, {name}"));
  }, 30_000);
});

const ctx = {
  resolve: (source: string) => Promise.resolve({ id: `resolved:${source}` }),
};

/** Call a (possibly object-form) plugin hook. */
function callHook(plugin: Plugin | undefined, name: keyof Plugin, ...args: unknown[]): unknown {
  const hook: unknown = plugin?.[name];
  const handler: unknown =
    typeof hook === "object" && hook !== null ? Reflect.get(hook, "handler") : hook;
  if (typeof handler !== "function") throw new TypeError(`no ${name} hook`);
  return Reflect.apply(handler, ctx, args);
}

function resolveFrom(
  options: TypedintlPluginOptions,
  importer: string,
  mode = "production",
): Promise<unknown> {
  const [main] = typedintl(options);
  const config: Pick<ResolvedConfig, "root" | "mode"> = { root: fixture, mode };
  const vitest = process.env["VITEST"];
  Reflect.deleteProperty(process.env, "VITEST");
  try {
    callHook(main, "configResolved", config);
  } finally {
    if (vitest !== undefined) process.env["VITEST"] = vitest;
  }
  return Promise.resolve(callHook(main, "resolveId", "typedintl/syntax/icu", importer, {}));
}

describe.skipIf(!existsSync(typedintlDist))("typedintl() resolveId", () => {
  const app = path.join(fixture, "src/entry.ts");
  const precompiled = { id: "resolved:typedintl/syntax/icu/precompiled" };

  it("aliases app code, but not node_modules, exclude globs or test mode", async () => {
    await expect(resolveFrom({}, app)).resolves.toEqual(precompiled);
    await expect(resolveFrom({}, "/x/node_modules/lib/index.js")).resolves.toBeNull();
    await expect(resolveFrom({ exclude: ["src/*.ts"] }, app)).resolves.toBeNull();
    await expect(resolveFrom({}, app, "test")).resolves.toBeNull();
    await expect(resolveFrom({ precompile: true }, app, "test")).resolves.toEqual(precompiled);
  });
});

describe("typedintl() dev server", () => {
  it("restarts when a custom configPath changes", async () => {
    const [main] = typedintl({ root: fixture, configPath: "typedintl.config.json" });
    const listeners = new Map<string, (file: string) => void>();
    const watcher = {
      add: vi.fn<(file: string) => void>(),
      on: (event: string, listener: (file: string) => void) => {
        listeners.set(event, listener);
      },
    };
    const restart = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const server = {
      watcher,
      restart,
      config: { logger: { warn: vi.fn<(message: string) => void>() } },
    };
    await callHook(main, "configureServer", server);
    const configFile = path.join(fixture, "typedintl.config.json");
    expect(watcher.add).toHaveBeenCalledWith(configFile);
    listeners.get("change")?.(path.join(fixture, "src/entry.ts"));
    expect(restart).not.toHaveBeenCalled();
    listeners.get("change")?.(configFile);
    expect(restart).toHaveBeenCalledTimes(1);
  });
});

describe("typedintl() dev server: added catalogs", () => {
  it("restarts when a catalog the transforms cannot cover is added", async () => {
    const [main] = typedintl({ root: fixture, configPath: "typedintl.any.json" });
    const listeners = new Map<string, (file: string) => void>();
    const watcher = {
      add: vi.fn<(file: string) => void>(),
      on: (event: string, listener: (file: string) => void) => {
        listeners.set(event, listener);
      },
    };
    const restart = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const warn = vi.fn<(message: string) => void>();
    await callHook(main, "configureServer", { watcher, restart, config: { logger: { warn } } });
    listeners.get("add")?.(path.join(fixture, "src/i18n/locales/de/new.ts"));
    expect(restart).not.toHaveBeenCalled();
    listeners.get("add")?.(path.join(fixture, "src/i18n/locales/de/new.yaml"));
    expect(restart).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("new.yaml cannot be precompiled");
  });
});
