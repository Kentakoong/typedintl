import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import type { Plugin } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeServers,
  coreDist,
  fixtureCopy,
  isRender,
  serveApp,
} from "../helpers/namespace-build.js";

// The plugin under `vite dev` (and Vitest, which runs on Vite's dev server), not only `vite build`:
// in serve mode `this.resolve` answers `{ id }` with no `external` field, and an import that was
// not answered stays the raw catalog (English only, no loaders).

const TIMEOUT = 120_000;

afterEach(async () => {
  Reflect.deleteProperty(globalThis, "renderPage");
  await closeServers();
}, TIMEOUT);

/** The virtual module a namespace import became in transformed client code (its URL). */
const NAMESPACE_URL_RE = /["'](\/@id\/__x00__typedintl-ns:[^"']+)["']/u;
const DEFINE_URL_RE = /["'](\/@id\/__x00__typedintl-def:[^"']+)["']/u;
const HANDLE = Symbol.for("typedintl.namespace");

/** A property of an object, or `undefined` for anything else. */
const propertyOf = (value: unknown, key: PropertyKey): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** The loader of `locale` on a namespace handle. */
function loaderOf(handle: unknown, locale: string): () => Promise<unknown> {
  const loader = propertyOf(propertyOf(propertyOf(handle, HANDLE), "loaders"), locale);
  if (typeof loader !== "function") throw new TypeError(`no ${locale} loader`);
  return async () => {
    const loaded: unknown = await Reflect.apply(loader, undefined, []);
    return loaded;
  };
}

/** A plugin that serves each of `ids` as a virtual module of its own (`export default "<id>"`). */
function virtualModules(ids: readonly string[]): Plugin {
  return {
    name: "fixture-virtual",
    resolveId: (source) => (ids.includes(source) ? source : null),
    load: (id) => (ids.includes(id) ? `export default ${JSON.stringify(id)};\n` : null),
  };
}

/** The module id a `/@id/` URL names. */
const idOf = (url: string | undefined): string => (url ?? "").replace("/@id/__x00__", "\0");

describe.skipIf(!existsSync(coreDist)).each(["vite", "vite7", "vite6"] as const)(
  "namespaces under the %s dev server",
  (name) => {
    it(
      "dev SSR: the default locale loads its words first, before any other locale",
      async () => {
        // The definition's loader of the default locale imports the namespace module itself: the
        // server resolves that URL again (with no importer of its own), and it must stay the words.
        const server = await serveApp(name, fixtureCopy("vite-ns-app"));
        await server.ssrLoadModule("/src/main.ts");
        const render: unknown = Reflect.get(globalThis, "renderPage");
        if (!isRender(render)) throw new TypeError("no renderer");
        await expect(render("en", "checkout")).resolves.toBe("Hello Ada | Checkout | Pay 12 now");
        const { common } = globalThis.pageNamespaces ?? {};
        const loaded = await loaderOf(common, "en")();
        // The words (plain data: the words module imports nothing), not the plugin's namespace.
        const words = propertyOf(loaded, "default");
        expect(words).not.toBe(common);
        expect(propertyOf(words, HANDLE)).toBeUndefined();
        expect(words).toMatchObject({ hello: "Hello {name}" });
        await expect(render("de", "checkout")).resolves.toBe(
          "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
        );
      },
      TIMEOUT,
    );

    it(
      "the default locale's loader serves its words, not the namespace, asked for first",
      async () => {
        const root = fixtureCopy("vite-ns-app");
        const first = await serveApp(name, root);
        const entry = await first.transformRequest("/src/routes/checkout.ts");
        const used = await first.transformRequest(
          idOf(NAMESPACE_URL_RE.exec(entry?.code ?? "")?.[1]),
        );
        const defined = await first.transformRequest(
          idOf(DEFINE_URL_RE.exec(used?.code ?? "")?.[1]),
        );
        const url = /"en": \(\) => import\("([^"]+)"\)/u.exec(defined?.code ?? "")?.[1] ?? "";
        expect(url).toMatch(/^\/src\/locales\/en\/checkout\.ts/u);
        // A server that has not seen the definition (a browser with the page cached, a warm
        // Vitest run) is asked for that URL with no importer: it must be the words module.
        const fresh = await serveApp(name, root);
        const words = (await fresh.transformRequest(url))?.code ?? "";
        expect(words).toContain("Pay {amount, number} now");
        expect(words).not.toContain("startNamespace");
        const fresher = await serveApp(name, root);
        const loaded = await fresher.ssrLoadModule(url);
        // The words, not the plugin's namespace.
        expect(propertyOf(loaded["default"], HANDLE)).toBeUndefined();
        expect(loaded["default"]).toMatchObject({ title: "Checkout" });
      },
      TIMEOUT,
    );

    it(
      "renders a non-default locale in dev SSR",
      async () => {
        const server = await serveApp(name, fixtureCopy("vite-ns-app"));
        await server.ssrLoadModule("/src/main.ts");
        const render: unknown = Reflect.get(globalThis, "renderPage");
        if (!isRender(render)) throw new TypeError("no renderer");
        await expect(render("de", "checkout")).resolves.toBe(
          "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
        );
        await expect(render("en", "account")).resolves.toContain("Hello Ada");
      },
      TIMEOUT,
    );

    it(
      "turns a client import into a namespace with a loader per locale",
      async () => {
        const server = await serveApp(name, fixtureCopy("vite-ns-app"));
        const entry = await server.transformRequest("/src/routes/checkout.ts");
        const url = NAMESPACE_URL_RE.exec(entry?.code ?? "")?.[1];
        expect(url).toBeDefined();
        const used = await server.transformRequest(idOf(url));
        const defineUrl = DEFINE_URL_RE.exec(used?.code ?? "")?.[1];
        expect(defineUrl).toBeDefined();
        const defined = (await server.transformRequest(idOf(defineUrl)))?.code ?? "";
        expect(defined).toContain("defineNamespace(");
        // Each locale's words under a URL of their own (the default locale's file is also the
        // namespace), the loaders wrapped once by the words loader.
        expect(defined).toMatch(
          /defineNamespace\("[^"]+", \/\*#__PURE__\*\/ __typedintl_loaded\(\{/u,
        );
        expect(defined).toMatch(
          /"de": \(\) => import\("\/src\/locales\/de\/checkout\.ts\?typedintl-words"\),/u,
        );
        expect(defined).toMatch(
          /"en": \(\) => import\("\/src\/locales\/en\/checkout\.ts\?typedintl-words"\),/u,
        );
        expect(defined).toMatch(/import __typedintl_loaded from "[^"]*typedintl-words-loader/u);
        // The route's import() is hoisted in the browser's code, as in a build.
        expect((await server.transformRequest("/src/main.ts"))?.code).toMatch(
          /\(__typedintl_preload\(\[__typedintl_ns0\]\), import\("\/src\/routes\/checkout\.ts"\)\)/u,
        );
        // The words module imports nothing: its words are plain data.
        const words = (await server.transformRequest("/src/locales/de/checkout.ts?typedintl-words"))
          ?.code;
        expect(words).not.toMatch(/\bimport\b/u);
        expect(words).toContain("Zur Kasse gehen");
      },
      TIMEOUT,
    );

    it(
      "hoists a lazy route's namespaces under a base path, and walks past virtual modules",
      async () => {
        // Under `base: "/sub/"` the served code imports `/sub/src/...`, a URL the module graph
        // keeps as `/src/...`: the walk must strip the base, or no route gets its preload.
        const root = fixtureCopy("vite-ns-app");
        writeFileSync(
          path.join(root, "src/extra.ts"),
          'import "virtual:fixture-static";\nexport const extra = () => import("virtual:fixture-lazy");\n',
        );
        const errors: string[] = [];
        const server = await serveApp(name, root, {
          base: "/sub/",
          onError: (message) => {
            errors.push(message);
          },
          plugins: [virtualModules(["virtual:fixture-static", "virtual:fixture-lazy"])],
        });
        expect((await server.transformRequest("/src/main.ts"))?.code).toMatch(
          /\(__typedintl_preload\(\[__typedintl_ns0\]\), import\("\/sub\/src\/routes\/checkout\.ts"\)\)/u,
        );
        // A virtual module is no file of the app: the walk neither serves nor follows it.
        expect((await server.transformRequest("/src/extra.ts"))?.code).toContain(
          'import("/sub/@id/virtual:fixture-lazy")',
        );
        expect(errors).toEqual([]);
      },
      TIMEOUT,
    );

    it(
      "a static import that fails to resolve fails its request, and is never an unhandled rejection",
      async () => {
        // As when the server closes or restarts in the middle of a transform: Vite then rejects
        // each `resolve`. Node ends a process on a rejection nothing handles.
        const root = fixtureCopy("vite-ns-app");
        writeFileSync(
          path.join(root, "src/closing.ts"),
          'import "virtual:closing";\nexport const lazy = () => import("./routes/checkout.js");\n',
        );
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown): void => {
          unhandled.push(reason);
        };
        process.on("unhandledRejection", onUnhandled);
        try {
          const server = await serveApp(name, root, {
            onError: () => {},
            plugins: [
              {
                name: "closing",
                enforce: "pre",
                resolveId(source) {
                  if (source === "virtual:closing") throw new Error("the server is closed");
                },
              },
            ],
          });
          await expect(server.transformRequest("/src/closing.ts")).rejects.toThrow(
            "the server is closed",
          );
          await setImmediate();
          expect(unhandled).toEqual([]);
        } finally {
          process.off("unhandledRejection", onUnhandled);
        }
      },
      TIMEOUT,
    );
  },
);

describe("the catalog watch", () => {
  it(
    "says why a file added while serving cannot be listed, and lists again once it is removed",
    async () => {
      const root = fixtureCopy("vite-ns-app");
      const errors: string[] = [];
      const server = await serveApp("vite", root, {
        onError: (message) => {
          errors.push(message);
        },
      });
      expect((await server.transformRequest("/src/main.ts"))?.code).toContain(
        "__typedintl_preload",
      );
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown): void => {
        unhandled.push(reason);
      };
      process.on("unhandledRejection", onUnhandled);
      try {
        // An import cannot name this file: the whole listing fails while it is there.
        const file = path.join(root, "src/locales/en/faq#1.ts");
        writeFileSync(file, "export default {};\n");
        server.watcher.emit("add", file);
        await vi.waitFor(() => {
          expect(errors.join("\n")).toContain("faq#1.ts");
        });
        rmSync(file);
        const reload = vi.spyOn(server.ws, "send");
        server.watcher.emit("unlink", file);
        await vi.waitFor(() => {
          expect(reload).toHaveBeenCalledWith({ type: "full-reload" });
        });
        server.moduleGraph.invalidateAll();
        expect((await server.transformRequest("/src/main.ts"))?.code).toContain(
          "__typedintl_preload",
        );
        // Vite may log the same failure for a module it was warming up meanwhile.
        expect(errors.filter((message) => !message.includes("faq#1.ts"))).toEqual([]);
        await setImmediate();
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    },
    TIMEOUT,
  );
});

describe("the config watch", () => {
  it(
    "restarts the dev server when the config's content changed, not on every change event",
    async () => {
      // A watcher reports a change for a file written just before it started (macOS replays
      // recent events) or saved without an edit: a restart then would cut off every request in
      // flight, server rendering included.
      const root = fixtureCopy("vite-ns-app");
      const server = await serveApp("vite", root);
      const restart = vi.spyOn(server, "restart").mockResolvedValue();
      const config = path.join(root, "typedintl.config.ts");
      server.watcher.emit("change", config);
      expect(restart).not.toHaveBeenCalled();
      writeFileSync(config, readFileSync(config, "utf8").replace('"de"', '"de", "fr"'));
      server.watcher.emit("change", config);
      expect(restart).toHaveBeenCalledOnce();
    },
    TIMEOUT,
  );
});

describe("the namespaces resolver", () => {
  it("resolves only imports that can name a namespace (each other import resolves once)", async () => {
    const { NamespaceIndex } = await import("../../src/plugins/namespace-index.js");
    const { namespacesPlugin } = await import("../../src/plugins/vite-namespaces.js");
    const { loadBuildSetup } = await import("../../src/precompile/setup.js");
    const root = fixtureCopy("vite-ns-app");
    const setup = loadBuildSetup({}, root);
    const plugin = namespacesPlugin(new NamespaceIndex({ ready: () => setup }));
    const hook = plugin.resolveId;
    const handler = typeof hook === "object" && hook !== null ? hook.handler : hook;
    if (typeof handler !== "function") throw new TypeError("no resolveId");
    const resolved: string[] = [];
    const context = {
      resolve: (source: string) => {
        resolved.push(source);
        return Promise.resolve(null);
      },
    };
    const importer = `${root}/src/main.ts`;
    for (const source of ["react", "./util", "@typedintl/core", "#locales/checkout"]) {
      // oxlint-disable-next-line no-await-in-loop -- One at a time: the order of `resolved` is checked.
      await Reflect.apply(handler, context, [source, importer, { isEntry: false }]);
    }
    expect(resolved).toEqual(["#locales/checkout"]);
  });
});
