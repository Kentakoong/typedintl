import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { typedintl } from "../../src/plugins/vite.js";
import { coreDist, fixtureCopy, isRender, type ViteName } from "../helpers/namespace-build.js";

// The plugin under `vite dev` (and Vitest, which runs on Vite's dev server), not only `vite build`:
// in serve mode `this.resolve` answers `{ id }` with no `external` field, and an import that was
// not answered stays the raw catalog (English only, no loaders).

const TIMEOUT = 120_000;

/** What the tests use of a Vite dev server, whatever its major. */
interface DevServer {
  ssrLoadModule(url: string): Promise<Record<string, unknown>>;
  transformRequest(url: string, options?: { ssr?: boolean }): Promise<{ code: string } | null>;
  close(): Promise<void>;
}

interface ServeVite {
  createServer(config: object): Promise<DevServer>;
}

const isServeVite = (value: unknown): value is ServeVite =>
  typeof value === "object" && value !== null && "createServer" in value;

const servers: DevServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  Reflect.deleteProperty(globalThis, "renderPage");
});

async function serve(name: ViteName, root: string): Promise<DevServer> {
  const vite: unknown = await import(name);
  if (!isServeVite(vite)) throw new TypeError(`${name} is not Vite`);
  const server = await vite.createServer({
    root,
    configFile: false,
    logLevel: "silent",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [typedintl()],
  });
  servers.push(server);
  return server;
}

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
        const server = await serve(name, fixtureCopy("vite-ns-app"));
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
        const server = await serve(name, fixtureCopy("vite-ns-app"));
        const entry = await server.transformRequest("/src/routes/checkout.ts");
        const url = NAMESPACE_URL_RE.exec(entry?.code ?? "")?.[1];
        expect(url, entry?.code).toBeDefined();
        const used = await server.transformRequest(idOf(url));
        const defineUrl = DEFINE_URL_RE.exec(used?.code ?? "")?.[1];
        expect(defineUrl, used?.code).toBeDefined();
        const defined = (await server.transformRequest(idOf(defineUrl)))?.code ?? "";
        expect(defined).toContain("defineNamespace(");
        expect(defined).toMatch(/"de": \(\) => import\("\/src\/locales\/de\/checkout\.ts"\)/u);
        expect(defined).toMatch(/"en": \(\) => import\("\/src\/locales\/en\/checkout\.ts"\)/u);
      },
      TIMEOUT,
    );
  },
);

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
      await Reflect.apply(handler, context, [source, importer, { isEntry: false }]);
    }
    expect(resolved).toEqual(["#locales/checkout"]);
  });
});
