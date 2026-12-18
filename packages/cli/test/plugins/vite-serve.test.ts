import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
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
/** The module id a `/@id/` URL names. */
const idOf = (url: string | undefined): string => (url ?? "").replace("/@id/__x00__", "\0");

describe.skipIf(!existsSync(coreDist)).each(["vite", "vite7", "vite6"] as const)(
  "namespaces under the %s dev server",
  (name) => {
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
        expect(defined).toMatch(/"de": \(\) => import\("\/src\/locales\/de\/checkout\.ts"\)/u);
        expect(defined).toMatch(/"en": \(\) => import\("\/src\/locales\/en\/checkout\.ts"\)/u);
      },
      TIMEOUT,
    );
  },
);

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
