import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hoistPlugin, vitestExternals } from "../../src/plugins/vite-hoist.js";
import { loadBuildSetup } from "../../src/precompile/setup.js";
import { fixtures } from "../helpers/namespace-build.js";

// The dev server's hoisting walks the modules as the server serves them. A walk that reaches a
// module being transformed reads that module's imports from its running transform, not from the
// server, which would wait for the transform: two routes that import each other lazily would wait
// on each other. A file change while a transform runs starts the walks' caches afresh, but must
// not lose the record of what is being transformed.

const ROOT = "/app";
const SOURCES: Readonly<Record<string, string>> = {
  "/app/a.ts": 'export const next = () => import("./b.ts");\n',
  "/app/b.ts": 'export const next = () => import("./a.ts");\n',
};

/** A project's setup, which the hoisting transform waits for (it reads none of it). */
const setup = loadBuildSetup(
  { root: path.join(fixtures, "namespace-app") },
  path.join(fixtures, "namespace-app"),
);

interface Served {
  readonly code: string;
}

/** A hook's function, whether the plugin gives it bare or as `{ handler }`. */
function hookOf(hook: unknown): (context: unknown, ...args: unknown[]) => unknown {
  const found: unknown =
    typeof hook === "object" && hook !== null ? Reflect.get(hook, "handler") : hook;
  if (typeof found !== "function") throw new TypeError("no hook");
  return (context, ...args): unknown => {
    const result: unknown = Reflect.apply(found, context, args);
    return result;
  };
}

/**
 * A dev server's browser environment over {@link SOURCES}, with the hoisting plugin: one transform
 * per module, which a request for it while it runs waits on (as Vite's). `onTransform` runs as each
 * transform starts, and may report a file change (`change`).
 */
function devServer(onTransform: (id: string, change: () => void) => void): {
  readonly request: (url: string) => Promise<Served | null>;
} {
  const plugin = hoistPlugin({ ready: () => setup }, { isBundled: () => Promise.resolve(false) });
  const running = new Map<string, Promise<Served | null>>();
  const context = {
    environment: {
      config: { root: ROOT, base: "/", consumer: "client" },
      transformRequest: (url: string): Promise<Served | null> => request(url),
      moduleGraph: {
        getModuleById: (id: string) => ({ url: id.slice(ROOT.length) }),
        getModuleByUrl: (url: string) => Promise.resolve({ id: path.posix.join(ROOT, url) }),
        invalidateModule: () => undefined,
      },
    },
    resolve: (specifier: string, importer: string) =>
      Promise.resolve({
        id: path.posix.join(path.posix.dirname(importer), specifier),
        external: false,
      }),
  };
  const transform = hookOf(plugin.transform);
  const change = (): void => {
    hookOf(plugin.watchChange)(context, "/app/c.ts", { event: "update" });
  };
  function request(url: string): Promise<Served | null> {
    const id = path.posix.join(ROOT, url);
    let found = running.get(id);
    if (found === undefined) {
      found = (async () => {
        onTransform(id, change);
        const source = SOURCES[id] ?? "";
        const out: unknown = await transform(context, source, id);
        const code: unknown =
          typeof out === "object" && out !== null ? Reflect.get(out, "code") : undefined;
        return { code: typeof code === "string" ? code : source };
      })();
      running.set(id, found);
    }
    return found;
  }
  hookOf(plugin.configResolved)(context, { command: "serve", mode: "development" });
  return { request };
}

/** `promise`, or a rejection once `ms` passed. */
const within = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new Error(`still waiting after ${ms} ms`));
      }, ms).unref();
    }),
  ]);

describe("hoisting in the dev server", () => {
  it("serves two routes that import each other lazily, cold", async () => {
    const server = devServer(() => undefined);
    const served = await within(server.request("/a.ts"), 2000);
    expect(served?.code).toContain('import("./b.ts")');
  });

  it("serves them when a file changes while the first one's transform runs", async () => {
    let changed = false;
    const server = devServer((id, change) => {
      if (id !== "/app/b.ts" || changed) return;
      changed = true;
      change();
    });
    const served = await within(server.request("/a.ts"), 2000);
    expect(changed).toBe(true);
    expect(served?.code).toContain('import("./b.ts")');
  });
});

// Under Vitest (mode "test"), the code a module runner is served has no `import` statements: each
// became an awaited `__vite_ssr_import__("<url>")` call, and `import()` became
// `__vite_ssr_dynamic_import__`. The walk reads those calls, in every environment of the run (jsdom
// is Vitest's client environment, node its ssr one), so a test reaches screens through `import()`
// with their words loading as in the browser.

const CART = "/app/locales/en/cart.ts";
const RUNNER: Readonly<Record<string, string>> = {
  "/app/page.ts": [
    `const __vite_ssr_import_0__ = await __vite_ssr_import__("/@id/__x00__typedintl-ns:${CART}?typedintl-from=/app/page.ts", {"importedNames":["default"]});`,
    'const __vite_ssr_import_1__ = await __vite_ssr_import__("/panel.ts");',
    'const later = () => __vite_ssr_dynamic_import__("/other.ts");',
    'const text = "__vite_ssr_import__(\\"/fake.ts\\")";',
  ].join("\n"),
  "/app/panel.ts": "export const panel = 1;\n",
  "/app/other.ts": `const __vite_ssr_import_0__ = await __vite_ssr_import__("/@id/__x00__typedintl-ns:/app/locales/en/other.ts?typedintl-from=/app/other.ts");\n`,
};

/**
 * A Vitest run's environment over {@link RUNNER}: the hoisting transform of `id`'s code. A bare
 * specifier resolves into `node_modules`; each URL the walk has the environment transform is
 * pushed to `transformed`.
 */
async function hoistUnderVitest(
  consumer: "client" | "server",
  mode: string,
  code: string,
  transformed: string[] = [],
  project?: object,
  loaderFunctions?: readonly string[],
): Promise<string | undefined> {
  const plugin = hoistPlugin(
    { ready: () => setup },
    { isBundled: () => Promise.resolve(false) },
    { loaderFunctions },
  );
  const ids = new Map<string, string>();
  const idOf = (url: string): string => {
    if (url.startsWith("\0")) return url;
    return path.posix.join(ROOT, url);
  };
  const context = {
    warn: (message: string) => {
      warned.push(message);
    },
    environment: {
      config: { root: ROOT, base: "/", consumer },
      transformRequest: (url: string) => {
        transformed.push(url);
        if (url === "/broken.ts") return Promise.reject(new Error("cannot resolve"));
        const source = RUNNER[path.posix.join(ROOT, url)];
        return Promise.resolve(source === undefined ? null : { code: source });
      },
      moduleGraph: {
        getModuleById: (id: string) => ({ url: id.slice(ROOT.length) }),
        getModuleByUrl: (url: string) => {
          const id = idOf(url);
          ids.set(url, id);
          return Promise.resolve({ id });
        },
        invalidateModule: () => undefined,
      },
    },
    resolve: (specifier: string, importer: string) =>
      Promise.resolve({
        id: specifier.startsWith(".")
          ? path.posix.join(path.posix.dirname(importer), specifier)
          : `${ROOT}/node_modules/${specifier}/index.mjs`,
        external: false,
      }),
  };
  hookOf(plugin.configResolved)(context, { command: "serve", mode, root: ROOT });
  if (project !== undefined) {
    hookOf(Reflect.get(plugin, "configureVitest"))(context, { project: { config: project } });
  }
  const out: unknown = await hookOf(plugin.transform)(context, code, "/app/test.ts");
  const result: unknown = typeof out === "object" && out !== null ? Reflect.get(out, "code") : out;
  return typeof result === "string" ? result : undefined;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("hoisting under Vitest", () => {
  const test = 'export const load = () => import("./page.ts");\n';

  it.each(["client", "server"] as const)(
    "%s environment: starts the namespaces a module runner's static imports reach, not its import()s",
    async (consumer) => {
      const code = await hoistUnderVitest(consumer, "test", test);
      expect(code).toContain(`import __typedintl_ns0 from "\\u0000typedintl-def:${CART}";`);
      expect(code).toContain('(__typedintl_preload([__typedintl_ns0]), import("./page.ts"))');
      // Not the namespace of `other.ts`, which `page.ts` imports with `import()`.
      expect(code).not.toContain("__typedintl_ns1");
    },
  );

  it("leaves the import() that names a module to vi.mock as it is", async () => {
    const mocked =
      'vi.mock(import("./page.ts"), () => ({}));\nexport const load = () => import("./other.ts");\n';
    const code = await hoistUnderVitest("client", "test", mocked);
    expect(code).toContain('vi.mock(import("./page.ts"), () => ({}));');
    expect(code).toContain('(__typedintl_preload([__typedintl_ns0]), import("./other.ts"))');
    expect(code).not.toContain("cart.ts");
  });

  // Vitest loads a dependency with Node, untransformed: a transform of it in Vitest's module graph
  // would have Vitest answer the next request for it from that graph (after `vi.resetModules()`,
  // a `vi.importActual` in a `vi.doMock` factory got an empty module). A dependency's imports are
  // never namespaces, so its walk would start nothing anyway.
  it("never has Vitest transform a dependency an import() names", async () => {
    const transformed: string[] = [];
    const code = await hoistUnderVitest(
      "server",
      "test",
      'export const dep = () => import("dep");\nexport const load = () => import("./page.ts");\n',
      transformed,
    );
    expect(transformed.filter((url) => url.includes("node_modules"))).toEqual([]);
    expect(code).toContain('export const dep = () => import("dep");');
    expect(code).toContain('(__typedintl_preload([__typedintl_ns0]), import("./page.ts"))');
  });

  it("never has Vitest transform an app file the project's config externalizes", async () => {
    const transformed: string[] = [];
    const code = await hoistUnderVitest(
      "server",
      "test",
      'export const load = () => import("./page.ts");\n',
      transformed,
      { server: { deps: { external: [/[\\/]page\.ts$/u] } } },
    );
    expect(transformed).toEqual([]);
    expect(code).toBeUndefined();
  });

  it("never has Vitest transform a module the project's config externalizes, past the first", async () => {
    const transformed: string[] = [];
    const code = await hoistUnderVitest(
      "server",
      "test",
      'export const load = () => import("./page.ts");\n',
      transformed,
      { server: { deps: { external: [/[\\/]panel\.ts$/u] } } },
    );
    expect(transformed).toEqual(["/page.ts"]);
    expect(code).toContain('(__typedintl_preload([__typedintl_ns0]), import("./page.ts"))');
  });

  it("starts nothing for an import() whose module fails to load, and still transforms", async () => {
    const broken = 'export const load = () => import("./broken.ts");\n';
    await expect(hoistUnderVitest("client", "test", broken)).resolves.toBeUndefined();
  });

  it("leaves a dev server's own code (not under Vitest) as it is", async () => {
    await expect(hoistUnderVitest("server", "development", test)).resolves.toBeUndefined();
  });

  it("takes `--mode test` outside Vitest (no VITEST) for no Vitest run", async () => {
    vi.stubEnv("VITEST", undefined);
    await expect(hoistUnderVitest("server", "test", test)).resolves.toBeUndefined();
  });
});

// `loaderFunctions` names the functions an app hands a module loader to (`createModuleLoader(() =>
// import("./dialog"))`, `lazy(() => import("./chart"))`): an `import()` written in such a call's
// arguments resolves once the words its module reaches loaded too, as `loadWithWords` does, so
// what the module reads on its first render is there.
const hoistLoaders = (code: string, loaderFunctions?: readonly string[]) =>
  hoistUnderVitest("client", "test", code, [], undefined, loaderFunctions);

/** A hoist plugin made with `loaderFunctions`, whatever a JavaScript config may pass. */
const hoistWith = (loaderFunctions: unknown) => () =>
  hoistPlugin(
    { ready: () => setup },
    { isBundled: () => Promise.resolve(false) },
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- What a JavaScript config may pass.
    { loaderFunctions: loaderFunctions as readonly string[] },
  );

/** The transform's warnings (`this.warn`), of every test of the file. */
const warned: string[] = [];

describe("loaderFunctions", () => {
  const waited =
    '__typedintl_loadWithWords(() => (__typedintl_preload([__typedintl_ns0]), import("./page.ts")))';

  it("waits for the words of an import() written in a listed call's arguments", async () => {
    const code = await hoistLoaders(
      'export const dialog = createModuleLoader(() => import("./page.ts"));\n',
      ["createModuleLoader"],
    );
    expect(code).toContain(`export const dialog = createModuleLoader(() => ${waited});`);
    expect(code).toContain(
      'import { preloadNamespaces as __typedintl_preload, loadWithWords as __typedintl_loadWithWords } from "@typedintl/core/namespace";',
    );
  });

  it("reads an import() anywhere in the arguments, and a member call by its dotted name", async () => {
    const code = await hoistLoaders(
      [
        'export const a = createLazyDialog({ loader: { load: () => import("./page.ts") } });',
        'export const b = React.lazy(() => import("./page.ts").then((m) => m));',
      ].join("\n"),
      ["createLazyDialog", "React.lazy"],
    );
    expect(code).toContain(`createLazyDialog({ loader: { load: () => ${waited} } })`);
    expect(code).toContain(`React.lazy(() => ${waited}.then((m) => m))`);
  });

  it("puts its imports after a hashbang and a directive prologue, not before them", async () => {
    const body = 'export const load = () => import("./page.ts");\n';
    const hoisted = await hoistLoaders(
      `#!/usr/bin/env node\n"use client";\n'use strict';\n${body}`,
    );
    expect(hoisted).toMatch(/^#!\/usr\/bin\/env node\n"use client";\n'use strict';\nimport /u);
    const plain = await hoistLoaders(`"use server"\n${body}`);
    expect(plain).toMatch(/^"use server"\nimport /u);
    expect(await hoistLoaders(`// note\n${body}`)).toMatch(/^import /u);
  });

  it("only starts the words of an import() outside a listed call, or in another function's call", async () => {
    const code = await hoistLoaders(
      [
        'export const a = () => import("./page.ts");',
        'export const b = createOther(() => import("./page.ts"));',
        'export const c = lazy(() => import("./page.ts"));',
      ].join("\n"),
      ["createModuleLoader", "React.lazy"],
    );
    expect(code).not.toContain("__typedintl_loadWithWords");
    expect(
      code?.match(/\(__typedintl_preload\(\[__typedintl_ns0\]\), import\("\.\/page\.ts"\)\)/gu),
    ).toHaveLength(3);
  });

  it("changes nothing without the option, and leaves an import() that reaches no words as it is", async () => {
    const plain = await hoistLoaders(
      'export const d = createModuleLoader(() => import("./page.ts"));\n',
    );
    expect(plain).toContain(
      'createModuleLoader(() => (__typedintl_preload([__typedintl_ns0]), import("./page.ts")))',
    );
    expect(plain).not.toContain("loadWithWords");
    const none = await hoistLoaders(
      'export const d = createModuleLoader(() => import("./panel.ts"));\n',
      ["createModuleLoader"],
    );
    expect(none).toBeUndefined();
  });

  it("still waits when the app already wrote loadWithWords around the import()", async () => {
    const code = await hoistLoaders(
      'export const d = createModuleLoader(() => loadWithWords(() => import("./page.ts")));\n',
      ["createModuleLoader"],
    );
    expect(code).toContain(`createModuleLoader(() => loadWithWords(() => ${waited}))`);
  });

  it("warns, with the file and line, of a listed call with no literal import() in its arguments", async () => {
    warned.length = 0;
    const code = await hoistLoaders(
      [
        'const load = () => import("./page.ts");',
        "export const named = createModuleLoader(load);",
        "export const computed = createModuleLoader(() => import(path));",
        'export const written = createModuleLoader(() => import("./page.ts"));',
      ].join("\n"),
      ["createModuleLoader"],
    );
    expect(code).toContain(`export const written = createModuleLoader(() => ${waited});`);
    expect(warned).toEqual([
      expect.stringMatching(/^test\.ts:2: createModuleLoader\(\) has no import\("\.\.\."\) /u),
      expect.stringMatching(/^test\.ts:3: createModuleLoader\(\) has no import\("\.\.\."\) /u),
    ]);
  });

  it("reads a module whose only listed call has no import() at all, to warn of it", async () => {
    const plugin = hoistPlugin(
      { ready: () => setup },
      { isBundled: () => Promise.resolve(false) },
      { loaderFunctions: ["createModuleLoader", "React.lazy", "$load"] },
    );
    const { transform } = plugin;
    const filter: unknown =
      typeof transform === "object" ? Reflect.get(transform.filter ?? {}, "code") : undefined;
    if (!(filter instanceof RegExp)) throw new TypeError("no code filter");
    expect(filter.test("export const page = createModuleLoader(load);")).toBe(true);
    expect(filter.test("const Page = React.lazy(load);")).toBe(true);
    expect(filter.test("const page = $load(load);")).toBe(true);
    expect(filter.test("const page = ReactXlazy(load);")).toBe(false);
    warned.length = 0;
    await hoistLoaders("export const page = createModuleLoader(load);\n", ["createModuleLoader"]);
    expect(warned).toHaveLength(1);
  });

  it("refuses loaderFunctions that are not a list of function names", () => {
    const make = hoistWith;
    expect(make("createModuleLoader")).toThrow(TypeError);
    expect(make("createModuleLoader")).toThrow(/loaderFunctions must be a list of function names/u);
    expect(make([1])).toThrow(TypeError);
    expect(make(["a b"])).toThrow(/"a b"/u);
    expect(make([""])).toThrow(TypeError);
    expect(make(["createModuleLoader", "React.lazy"])).not.toThrow();
    expect(make(undefined)).not.toThrow();
  });
});

describe("the modules a Vitest project loads untransformed", () => {
  it("are its dependencies, its module directories' modules and its externals, minus its inlines", () => {
    const external = vitestExternals({
      deps: { moduleDirectories: ["/node_modules/", "/libs/"] },
      server: { deps: { external: [/[\\/]vendor[\\/]/u], inline: [/[\\/]vendor[\\/]own/u] } },
    });
    expect(external("/app/node_modules/dep/index.mjs")).toBe(true);
    expect(external("/app/libs/tool/index.mjs")).toBe(true);
    expect(external("/app/vendor/clock.mjs")).toBe(true);
    expect(external("/app/vendor/own.ts")).toBe(false);
    expect(external("/app/src/page.ts")).toBe(false);
  });

  it("are only its dependencies with no such config", () => {
    const external = vitestExternals({ deps: {}, server: { deps: {} } });
    expect(external("/app/node_modules/dep/index.mjs")).toBe(true);
    expect(external("/app/vendor/clock.mjs")).toBe(false);
  });
});
