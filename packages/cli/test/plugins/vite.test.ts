import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Plugin, ResolvedConfig } from "vite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { typedintl, type TypedintlPluginOptions } from "../../src/plugins/vite.js";
import { fixtureCopy } from "../helpers/namespace-build.js";

const fixture = fileURLToPath(new URL("../fixtures/vite-app/", import.meta.url));
const typedintlDist = fileURLToPath(
  new URL("../../../typedintl/dist/syntax/icu/precompiled/index.js", import.meta.url),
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

/** Run `fn` as a build outside Vitest would (`VITEST` unset), where the plugin aliases the parser. */
async function outsideVitest<T>(fn: () => Promise<T>): Promise<T> {
  const vitest = process.env["VITEST"];
  Reflect.deleteProperty(process.env, "VITEST");
  try {
    return await fn();
  } finally {
    if (vitest !== undefined) process.env["VITEST"] = vitest;
  }
}

/**
 * Matches a chunk that holds `template` and a packed registration entry for it, however the
 * bundler spaces it: the template itself, or a ref to the catalog's binding (`home.welcome`).
 * The render assertions check that the refs read the right strings.
 */
const registers = (template: string): RegExp => {
  const literal = JSON.stringify(template).replaceAll(/[$()*+.?[\\\]^{|}]/gu, "\\$&");
  const ref = String.raw`[\[,]\s*[A-Za-z_$][\w$]*(?:\.[\w$]+|\[[^\]]+\])+,\s*\[`;
  return new RegExp(`${literal},\\s*\\[|${literal}[^]*registerCompiled\\(\\[[^]*${ref}`, "u");
};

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
    expect(all).not.toMatch(/from "@typedintl\/core\/syntax\/icu"/u);
    const render = await renderFrom(run);
    await expect(render("en")).resolves.toBe(
      "Welcome back, Ada | 2 new messages | Your shop at a glance.",
    );
    await expect(render("de")).resolves.toBe(GERMAN);
  }, 30_000);

  it("refuses a catalog with an unsafe key, naming the key and the file", async () => {
    const file = "src/i18n/locales/de/home.ts";
    const cases: readonly (readonly [content: string, key: string])[] = [
      ['export const home = { title: "Hallo", "__proto__": { x: "y" } };\n', "__proto__"],
      ['export const home = { nested: [{ constructor: "x" }] };\n', "constructor"],
    ];
    for (const [content, key] of cases) {
      const dir = mkdtempSync(path.join(path.dirname(fixture), ".poisoned-"));
      outDirs.push(dir);
      cpSync(fixture, dir, { recursive: true });
      writeFileSync(path.join(dir, file), content);
      // oxlint-disable-next-line no-await-in-loop -- One build at a time.
      await expect(buildFixture("client", { precompile: true }, dir)).rejects.toThrow(
        new RegExp(`Unsafe catalog key "${key}" at ${file.replaceAll(".", "\\.")}`, "u"),
      );
    }
  }, 60_000);

  it("refuses a computed unsafe key in a TypeScript catalog", async () => {
    const dir = mkdtempSync(path.join(path.dirname(fixture), ".poisoned-ts-"));
    outDirs.push(dir);
    cpSync(fixture, dir, { recursive: true });
    writeFileSync(
      path.join(dir, "src/i18n/locales/de/home.ts"),
      'export const home = {\n  title: "Willkommen zurück, {name}",\n  ["prototype"]: "x",\n};\n',
    );
    await expect(buildFixture("client", { precompile: true }, dir)).rejects.toThrow(
      /Unsafe catalog key "prototype" at src\/i18n\/locales\/de\/home\.ts:3:4/u,
    );
  }, 30_000);

  it("precompile: false keeps the parser and registers nothing", async () => {
    const run = await buildFixture("client", { precompile: false });
    const all = [...run.files.values()].join("\n");
    expect(all).toContain(PARSER_MARKER);
    expect(all).not.toContain("__typedintl_registerCompiled");
  }, 30_000);

  it('precompile: "client": the server build keeps the parser and registers nothing', async () => {
    const run = await outsideVitest(() => buildFixture("ssr", { precompile: "client" }));
    const all = [...run.files.values()].join("\n");
    expect(all).toContain(PARSER_MARKER);
    expect(all).not.toContain("registerCompiled");
    expect(all).not.toContain("syntax/icu/precompiled");
    const render = await renderFrom(run);
    await expect(render("de")).resolves.toBe(GERMAN);
  }, 30_000);

  it('precompile: "client": the client build is the one precompile: true makes', async () => {
    const [client, full] = await outsideVitest(async () => [
      await buildFixture("client", { precompile: "client" }),
      await buildFixture("client", { precompile: true }),
    ]);
    expect([...client.files.entries()]).toEqual([...full.files.entries()]);
    expect([...client.files.values()].join("\n")).not.toContain(PARSER_MARKER);
    await expect((await renderFrom(client))("de")).resolves.toBe(GERMAN);
  }, 60_000);

  it('precompile: "client": server catalogs are still checked and marked trusted', async () => {
    const run = await outsideVitest(() => buildFixture("ssr", { precompile: "client" }));
    const all = [...run.files.values()].join("\n");
    expect(all).not.toContain("registerCompiled");
    expect(all).toMatch(/trustedCatalog\(/u);
    await expect((await renderFrom(run))("de")).resolves.toBe(GERMAN);
    const dir = mkdtempSync(path.join(path.dirname(fixture), ".invalid-ssr-"));
    outDirs.push(dir);
    cpSync(fixture, dir, { recursive: true });
    writeFileSync(
      path.join(dir, "src/i18n/locales/de/home.ts"),
      'export const home = {\n  title: "Willkommen {name",\n};\n',
    );
    await expect(
      outsideVitest(() => buildFixture("ssr", { precompile: "client" }, dir)),
    ).rejects.toThrow(/src\/i18n\/locales\/de\/home\.ts/u);
  }, 60_000);

  it("under Vitest, by default: keeps the parser (inline messages format), registers IR", async () => {
    const run = await buildFixture("client", {});
    const all = [...run.files.values()].join("\n");
    expect(all).toContain(PARSER_MARKER);
    expect(all).toMatch(registers("Willkommen zurück, {name}"));
  }, 30_000);
});

let consumer: "client" | "server" = "client";
const ctx = {
  resolve: (source: string) => Promise.resolve({ id: `resolved:${source}` }),
  get environment() {
    return { config: { consumer } };
  },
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
  return Promise.resolve(callHook(main, "resolveId", "@typedintl/core/syntax/icu", importer, {}));
}

describe.skipIf(!existsSync(typedintlDist))("typedintl() resolveId", () => {
  const app = path.join(fixture, "src/entry.ts");
  const precompiled = { id: "resolved:@typedintl/core/syntax/icu/precompiled" };

  it("aliases app code, but not node_modules, exclude globs or test mode", async () => {
    await expect(resolveFrom({}, app)).resolves.toEqual(precompiled);
    await expect(resolveFrom({}, "/x/node_modules/lib/index.js")).resolves.toBeNull();
    await expect(resolveFrom({ exclude: ["src/*.ts"] }, app)).resolves.toBeNull();
    await expect(resolveFrom({}, app, "test")).resolves.toBeNull();
    await expect(resolveFrom({ precompile: true }, app, "test")).resolves.toEqual(precompiled);
  });

  it('precompile: "client" aliases in the client environment only', async () => {
    await expect(resolveFrom({ precompile: "client" }, app)).resolves.toEqual(precompiled);
    consumer = "server";
    try {
      await expect(resolveFrom({ precompile: "client" }, app)).resolves.toBeNull();
      await expect(resolveFrom({}, app)).resolves.toEqual(precompiled);
    } finally {
      consumer = "client";
    }
  });
});

describe("typedintl() dev server", () => {
  it("restarts when a custom configPath's content changes", async () => {
    const root = fixtureCopy("vite-app");
    const [main] = typedintl({ root, configPath: "typedintl.config.json" });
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
    const configFile = path.join(root, "typedintl.config.json");
    expect(watcher.add).toHaveBeenCalledWith(configFile);
    listeners.get("change")?.(path.join(root, "src/entry.ts"));
    // A change event without an edit (a save, a watcher replaying a recent write) is no change.
    listeners.get("change")?.(configFile);
    expect(restart).not.toHaveBeenCalled();
    writeFileSync(configFile, `${readFileSync(configFile, "utf8").trimEnd()}\n\n`);
    listeners.get("change")?.(configFile);
    expect(restart).toHaveBeenCalledTimes(1);
  });
});

describe("typedintl() dev server: a broken config", () => {
  it("keeps watching the files the failed load reached, so fixing the base restarts", async () => {
    const root = fixtureCopy("vite-app");
    writeFileSync(path.join(root, "base.json"), "{ not json");
    writeFileSync(path.join(root, "typedintl.config.json"), '{"extends":"./base.json"}');
    const [main] = typedintl({ root, configPath: "typedintl.config.json" });
    const listeners = new Map<string, (file: string) => void>();
    const watcher = {
      add: vi.fn<(file: string) => void>(),
      on: (event: string, listener: (file: string) => void) => {
        listeners.set(event, listener);
      },
    };
    const restart = vi.fn<() => Promise<void>>(() => Promise.resolve());
    const error = vi.fn<(message: string) => void>();
    const server = {
      watcher,
      restart,
      config: { logger: { warn: vi.fn<(message: string) => void>(), error } },
    };
    // The load fails: the hook reports it and does not throw (`buildStart` fails the start).
    await callHook(main, "configureServer", server);
    expect(error).toHaveBeenCalledOnce();
    const base = path.join(root, "base.json");
    expect(watcher.add).toHaveBeenCalledWith(base);
    expect(watcher.add).toHaveBeenCalledWith(path.join(root, "typedintl.config.json"));
    writeFileSync(base, JSON.stringify({ locales: ["en"] }));
    listeners.get("change")?.(base);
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

const get = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** The `include` patterns of a plugin's `transform` hook `id` filter. */
function filterIncludes(plugin: Plugin | undefined): RegExp[] {
  const include = get(get(get(plugin, "transform"), "filter"), "id");
  const list = get(include, "include");
  return Array.isArray(list) ? list.filter((re) => re instanceof RegExp) : [];
}

const filterMatches = (plugin: Plugin | undefined, file: string): boolean =>
  filterIncludes(plugin).some((re) => re.test(file.replaceAll("\\", "/")));

describe.skipIf(!existsSync(typedintlDist))("typedintl() hook filters", () => {
  it("narrow the transform filters to the catalog directories once the config loads", async () => {
    const [main] = typedintl({});
    await callHook(main, "config", { root: fixture }, { command: "build", mode: "production" });
    const catalogFile = path.join(fixture, "src/i18n/locales/de/home.ts");
    expect(filterMatches(main, catalogFile)).toBe(true);
    expect(filterMatches(main, `${catalogFile}?v=1`)).toBe(true);
    expect(filterMatches(main, path.join(fixture, "src/entry.ts"))).toBe(false);
    expect(filterMatches(main, path.join(fixture, "src/i18n/locales/de/home.json"))).toBe(false);
  });
});

/** A project whose `catalogs` globs are written with a leading `/` and `./`. */
function slashProject(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "typedintl-vite-filter-"));
  outDirs.push(dir);
  mkdirSync(path.join(dir, "locales"));
  mkdirSync(path.join(dir, "src/i18n"), { recursive: true });
  const config = {
    locales: ["en"],
    syntax: "icu",
    catalogs: ["/locales/*.mjs", "./src/i18n/*.ts"],
  };
  writeFileSync(path.join(dir, "typedintl.config.json"), JSON.stringify(config));
  writeFileSync(path.join(dir, "locales/en.mjs"), 'export default { hi: "Hi {name}" };');
  writeFileSync(path.join(dir, "src/i18n/en.ts"), 'export default { hi: "Hi {name}" };');
  return dir;
}

describe("typedintl() hook filters: glob forms", () => {
  it("read leading `/` and `./` globs relative to the root, as the CLI does", async () => {
    const dir = slashProject();
    const [main] = typedintl({ precompile: false });
    await callHook(main, "config", { root: dir }, { command: "build", mode: "production" });
    expect(filterMatches(main, path.join(dir, "locales/en.mjs"))).toBe(true);
    expect(filterMatches(main, path.join(dir, "src/i18n/en.ts"))).toBe(true);
    expect(filterMatches(main, "/locales/en.mjs")).toBe(false);
    expect(filterMatches(main, path.join(dir, "src/entry.ts"))).toBe(false);
  });

  it("match ids under the real and the symlinked root (`resolve.preserveSymlinks`)", async () => {
    const real = slashProject();
    const link = `${real}-link`;
    symlinkSync(real, link);
    outDirs.push(link);
    const [main] = typedintl({ precompile: false });
    await callHook(main, "config", { root: link }, { command: "build", mode: "production" });
    for (const dir of [link, realpathSync.native(link)]) {
      expect(filterMatches(main, path.join(dir, "locales/en.mjs"))).toBe(true);
      expect(filterMatches(main, path.join(dir, "src/i18n/en.ts"))).toBe(true);
      expect(filterMatches(main, path.join(dir, "src/entry.ts"))).toBe(false);
    }
  });

  it("ignore case on Windows, where `C:\\` and `c:\\` name the same directory", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      const [main] = typedintl({ precompile: false });
      await callHook(main, "config", { root: fixture }, { command: "build", mode: "production" });
      const catalog = path.join(fixture, "src/i18n/locales/de/home.ts");
      expect(filterIncludes(main).map((re) => re.flags)).toEqual(["iu"]);
      expect(filterMatches(main, catalog.toUpperCase())).toBe(true);
    } finally {
      if (platform !== undefined) Object.defineProperty(process, "platform", platform);
    }
  });

  it("reload the setup when the resolved root differs from the `config` hook's", async () => {
    const dir = slashProject();
    const [main] = typedintl({ precompile: false });
    await callHook(main, "config", { root: fixture }, { command: "build", mode: "production" });
    expect(filterMatches(main, path.join(dir, "locales/en.mjs"))).toBe(false);
    await callHook(main, "configResolved", { root: dir, mode: "production" });
    expect(filterMatches(main, path.join(dir, "locales/en.mjs"))).toBe(true);
    expect(filterMatches(main, path.join(fixture, "src/i18n/locales/de/home.ts"))).toBe(false);
  });
});

// Review finding L1: the key check and the trust mark do not depend on the syntax.
describe("typedintl() transform: other syntaxes", () => {
  it("checks keys and marks static catalogs of a simple-syntax config", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "typedintl-vite-simple-"));
    outDirs.push(root);
    writeFileSync(
      path.join(root, "typedintl.config.json"),
      JSON.stringify({ syntax: "simple", catalogs: ["src/locales/*.ts"] }),
    );
    const [main] = typedintl({ root });
    const errors: string[] = [];
    const hookThis = {
      ...ctx,
      warn: () => undefined,
      error: (message: string) => {
        errors.push(message);
        throw new Error(message);
      },
    };
    const transform = (code: string): Promise<unknown> => {
      const hook: unknown = main?.transform;
      const handler: unknown =
        typeof hook === "object" && hook !== null ? Reflect.get(hook, "handler") : hook;
      if (typeof handler !== "function") throw new TypeError("no transform hook");
      return Promise.resolve(
        Reflect.apply(handler, hookThis, [code, path.join(root, "src/locales/de.ts")]),
      );
    };
    const out: unknown = await transform('export default { hi: "Hallo {name}" };\n');
    const code: unknown =
      typeof out === "object" && out !== null ? Reflect.get(out, "code") : undefined;
    expect(code).toContain("__typedintl_trustedCatalog(__typedintl_default);");
    expect(code).not.toContain("registerCompiled");
    await expect(transform('export default { a: { prototype: "x" } };\n')).rejects.toThrow(
      'Unsafe catalog key "prototype"',
    );
    expect(errors).toHaveLength(1);
  });

  it("leaves a CommonJS (.cjs) catalog untouched, so the build does not mix module systems", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "typedintl-vite-cjs-"));
    outDirs.push(root);
    writeFileSync(
      path.join(root, "typedintl.config.json"),
      JSON.stringify({ syntax: "icu", catalogs: ["src/locales/*.cjs"] }),
    );
    const [main] = typedintl({ root });
    const warnings: string[] = [];
    const hookThis = {
      ...ctx,
      warn: (message: string) => {
        warnings.push(message);
      },
      debug: () => undefined,
      error: (message: string) => {
        throw new Error(message);
      },
    };
    const call = (name: "buildStart" | "transform", ...args: unknown[]): Promise<unknown> => {
      const hook: unknown = main?.[name];
      const handler: unknown =
        typeof hook === "object" && hook !== null ? Reflect.get(hook, "handler") : hook;
      if (typeof handler !== "function") throw new TypeError(`no ${name} hook`);
      return Promise.resolve(Reflect.apply(handler, hookThis, args));
    };
    mkdirSync(path.join(root, "src/locales"), { recursive: true });
    const file = path.join(root, "src/locales/de.cjs");
    const code = 'module.exports = { hi: "Hallo {name}" };\n';
    writeFileSync(file, code);
    await call("buildStart");
    expect(warnings.join("\n")).toContain("CommonJS .cjs module");
    await expect(call("transform", code, file)).resolves.toBeNull();
  });
});

describe("typedintl() transform: JSON files", () => {
  it("fails the build on a JSON catalog the catalogs globs match, and never transforms it", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "typedintl-vite-json-"));
    outDirs.push(root);
    writeFileSync(
      path.join(root, "typedintl.config.json"),
      JSON.stringify({ syntax: "icu", catalogs: ["src/locales/*.{ts,json}"] }),
    );
    mkdirSync(path.join(root, "src/locales"), { recursive: true });
    writeFileSync(path.join(root, "src/locales/en.ts"), 'export default { hi: "Hi {name}" };\n');
    const file = path.join(root, "src/locales/de.json");
    const json = '{ "hi": "Hallo {name}", "__proto__": { "x": "y" } }\n';
    writeFileSync(file, json);
    const plugins = typedintl({ root });
    expect(plugins.map((plugin) => plugin.name)).not.toContain("typedintl:json");
    const [main] = plugins;
    const warnings: string[] = [];
    const hookThis = {
      ...ctx,
      warn: (message: string) => {
        warnings.push(message);
      },
      debug: () => undefined,
      error: (message: string) => {
        throw new Error(message);
      },
    };
    const call = (name: "buildStart", ...args: unknown[]): Promise<unknown> => {
      const hook: unknown = main?.[name];
      const handler: unknown =
        typeof hook === "object" && hook !== null ? Reflect.get(hook, "handler") : hook;
      if (typeof handler !== "function") throw new TypeError(`no ${name} hook`);
      return Promise.resolve(Reflect.apply(handler, hookThis, args));
    };
    await callHook(main, "config", { root }, { command: "build", mode: "production" });
    expect(filterMatches(main, path.join(root, "src/locales/en.ts"))).toBe(true);
    expect(filterMatches(main, file)).toBe(false);
    // Not even the unsafe key is looked at: Vite's own JSON plugin handles the file.
    // A JSON catalog fails the build: precompiled, the runtime could not format its messages.
    await expect(call("buildStart")).rejects.toThrow(
      /src\/locales\/de\.json is a JSON catalog, which typedintl no longer loads or precompiles\. .*typedintl migrate/u,
    );
  });

  it("builds past JSON that is no catalog (no locale in its name)", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "typedintl-vite-json-"));
    outDirs.push(root);
    writeFileSync(
      path.join(root, "typedintl.config.json"),
      JSON.stringify({ syntax: "icu", catalogs: ["src/locales/**/*"] }),
    );
    mkdirSync(path.join(root, "src/locales/fixtures"), { recursive: true });
    writeFileSync(path.join(root, "src/locales/en.ts"), 'export default { hi: "Hi {name}" };\n');
    writeFileSync(path.join(root, "src/locales/fixtures/sample.json"), '{ "a": 1 }\n');
    writeFileSync(path.join(root, "src/locales/tsconfig.json"), "{}\n");
    const [main] = typedintl({ root });
    const warnings: string[] = [];
    const hook: unknown = main?.buildStart;
    if (typeof hook !== "function") throw new TypeError("no buildStart hook");
    await callHook(main, "config", { root }, { command: "build", mode: "production" });
    await Reflect.apply(hook, { ...ctx, warn: (message: string) => warnings.push(message) }, []);
    expect(warnings).toEqual([]);
  });
});
