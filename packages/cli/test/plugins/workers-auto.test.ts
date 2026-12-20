import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readWordsWith, wordsFromDirectory } from "@typedintl/core/namespace";
import { Miniflare } from "miniflare";
import { createBuilder, type Plugin } from "vite";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { typedintl, type TypedintlPluginOptions } from "../../src/plugins/vite.js";
import { coreDist, fixtureCopy } from "../helpers/namespace-build.js";

// An app built for Cloudflare Workers as `@cloudflare/vite-plugin` builds it: one build of a
// client and a Worker environment (whose packages resolve with the `workerd` condition), the
// Worker built first, and a Worker config that names its static assets binding. With no option
// and no line in the Worker, the Worker's script holds no words: it reads the client's words files
// from its `ASSETS` binding, under Vite's `base`. Served by workerd, through Miniflare.

const TIMEOUT = 180_000;
const BASE = "/app/";
/** The conditions `@cloudflare/vite-plugin` resolves a Worker's packages with. */
const WORKERD_CONDITIONS = ["workerd", "worker", "module", "browser"];
/** Every phrase of the app's namespaces, in both languages. */
const PHRASES = ["Zur Kasse gehen", "Eckladen", "Your account", "Dein Konto"];

/** The Worker: the app's page as text. */
const WORKER = `import "./main";

export default {
  async fetch(request: Request): Promise<Response> {
    const [, , locale, page] = new URL(request.url).pathname.split("/");
    try {
      return new Response(await globalThis.renderPage?.(locale as "de", page as "checkout"));
    } catch (error) {
      return new Response(String(error), { status: 500 });
    }
  },
};
`;

/** The same Worker with a reader of the app's own beside the automatic one, counting its reads. */
const WORKER_WITH_READER = `import { readWordsWith, wordsFromAssets } from "@typedintl/core/namespace";
import { env } from "cloudflare:workers";
import "./main";

let reads = 0;
readWordsWith(
  wordsFromAssets((url) => {
    reads++;
    return (env as { ASSETS: { fetch(url: string): Promise<Response> } }).ASSETS.fetch(url);
  }, "https://assets.invalid${BASE}"),
);

export default {
  async fetch(request: Request): Promise<Response> {
    const [, , locale, page] = new URL(request.url).pathname.split("/");
    try {
      const text = await globalThis.renderPage?.(locale as "de", page as "checkout");
      return new Response(text, { headers: { "x-reads": String(reads) } });
    } catch (error) {
      return new Response(String(error), { status: 500 });
    }
  },
};
`;

const WRANGLER = `{
  // The Worker's static assets: the client build, which it reads its words from too.
  "name": "app",
  "main": "src/worker.ts",
  "assets": { "directory": "./.out-client", "binding": "ASSETS" },
}
`;

interface Built {
  readonly root: string;
  readonly client: string;
  readonly server: string;
  /** How often the client environment was built. */
  readonly clientBuilds: number;
  readonly warnings: readonly string[];
}

/** Every file of a folder, by its path under it (`/` separated). */
function filesOf(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    if (!/\.(?:js|json)$/u.test(name)) continue;
    files.set(name.replaceAll("\\", "/"), readFileSync(path.join(dir, name), "utf8"));
  }
  return files;
}

/** One build of the app's client and Worker environments, the Worker first. */
async function buildWorkerApp(options: {
  readonly worker: string;
  readonly wrangler?: string | undefined;
  readonly plugin?: TypedintlPluginOptions | undefined;
  /** Vite's `base`. @default BASE */
  readonly base?: string | undefined;
  /** More plugins. */
  readonly plugins?: readonly Plugin[] | undefined;
}): Promise<Built> {
  const root = fixtureCopy("vite-ns-app");
  writeFileSync(path.join(root, "src/worker.ts"), options.worker);
  if (options.wrangler !== undefined)
    writeFileSync(path.join(root, "wrangler.jsonc"), options.wrangler);
  const client = path.join(root, ".out-client");
  const server = path.join(root, ".out-worker");
  const warnings: string[] = [];
  let clientBuilds = 0;
  const counted: Plugin = {
    name: "test:client-builds",
    buildStart() {
      if (this.environment.name === "client") clientBuilds += 1;
    },
  };
  const output = { entryFileNames: "[name].js" };
  const builder = await createBuilder({
    root,
    base: options.base ?? BASE,
    configFile: false,
    logLevel: "warn",
    customLogger: {
      info: () => undefined,
      warn: (message) => {
        warnings.push(message);
      },
      warnOnce: (message) => {
        warnings.push(message);
      },
      error: () => undefined,
      clearScreen: () => undefined,
      hasErrorLogged: () => false,
      hasWarned: false,
    },
    plugins: [
      typedintl({ precompile: true, ...options.plugin }),
      counted,
      ...(options.plugins ?? []),
    ],
    environments: {
      client: {
        build: {
          outDir: client,
          emptyOutDir: true,
          minify: false,
          modulePreload: false,
          rolldownOptions: { input: path.join(root, "src/main.ts"), output },
        },
      },
      ssr: {
        resolve: { conditions: WORKERD_CONDITIONS, noExternal: true },
        build: {
          outDir: server,
          emptyOutDir: true,
          minify: false,
          ssr: path.join(root, "src/worker.ts"),
          // The runtime's module, which the second Worker imports itself.
          rolldownOptions: { output, external: ["cloudflare:workers"] },
        },
      },
    },
    // `@cloudflare/vite-plugin`'s order: the Worker, then the client.
    builder: {
      async buildApp(app) {
        const { ssr, client: browser } = app.environments;
        if (ssr === undefined || browser === undefined) throw new Error("no environments");
        await app.build(ssr);
        await app.build(browser);
      },
    },
  });
  await builder.buildApp();
  return { root, client, server, clientBuilds, warnings };
}

/** A built Worker's module: its `fetch`. */
interface WorkerModule {
  readonly default: { fetch(request: Request): Promise<Response> };
}

const isWorkerModule = (value: unknown): value is WorkerModule =>
  typeof value === "object" &&
  value !== null &&
  "default" in value &&
  typeof value.default === "object" &&
  value.default !== null &&
  "fetch" in value.default &&
  typeof value.default.fetch === "function";

afterEach(() => {
  Reflect.deleteProperty(globalThis, Symbol.for("typedintl.wordsReader"));
});

const running: Miniflare[] = [];
afterAll(async () => {
  await Promise.all(running.map((worker) => worker.dispose()));
});

/** The built Worker, served with the client build as its assets, under `base` as deployed. */
function serve(built: Built): (url: string) => ReturnType<Miniflare["dispatchFetch"]> {
  // The assets as the browser fetches them: under `/app/`.
  const assets = path.join(built.root, ".assets");
  mkdirSync(assets, { recursive: true });
  cpSync(built.client, path.join(assets, BASE), { recursive: true });
  const worker = new Miniflare({
    workers: [
      {
        config: {
          name: "app",
          compatibilityDate: "2026-01-01",
          manifest: {
            mainModule: "worker.js",
            modulesRoot: built.server,
            modules: Object.fromEntries(
              [...filesOf(built.server)]
                .filter(([name]) => name.endsWith(".js"))
                .map(([name, contents]) => [name, { type: "esm" as const, contents }]),
            ),
          },
          env: { ASSETS: { type: "assets" } },
          assets: { directory: assets, hasUserWorker: true },
        },
      },
    ],
  });
  running.push(worker);
  return (url) => worker.dispatchFetch(`http://localhost${url}`);
}

// Not on Windows: what runs here is workerd and the reader, neither of which differs there, and
// its hosted runners start workerd slowly.
const skipped = !existsSync(coreDist) || process.platform === "win32";

describe.skipIf(skipped)("a Workers build with no option (serverWords: auto)", () => {
  it(
    "builds the client first, once, and the Worker reads its words from ASSETS by itself",
    async () => {
      const built = await buildWorkerApp({ worker: WORKER, wrangler: WRANGLER });
      expect(built.warnings).toEqual([]);
      expect(built.clientBuilds).toBe(1);
      const server = filesOf(built.server);
      const client = filesOf(built.client);
      // The script: code only. The words are in the client's files, once.
      for (const phrase of PHRASES) {
        expect([...server.values()].filter((code) => code.includes(phrase))).toEqual([]);
        expect([...client.values()].filter((code) => code.includes(phrase))).toHaveLength(1);
      }
      expect([...server.values()].some((code) => code.includes('"cloudflare:workers"'))).toBe(true);
      // No build-only record in the client's output: only what the browser loads.
      expect(existsSync(path.join(built.client, ".vite"))).toBe(false);
      expect([...client.keys()].filter((file) => !file.startsWith("assets/"))).toEqual(["main.js"]);

      const fetchPage = serve(built);
      const page = async (url: string): Promise<string> => {
        const response = await fetchPage(url);
        const text = await response.text();
        expect(`${response.status} ${text}`).toBe(`200 ${text}`);
        return text;
      };
      await expect(page("/app/de/checkout")).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
      await expect(page("/app/en/account")).resolves.toBe("Hello Ada | Your account | Sign out");
    },
    TIMEOUT,
  );

  it(
    "uses a reader of the app's own where it sets one, and renders the same",
    async () => {
      const built = await buildWorkerApp({ worker: WORKER_WITH_READER, wrangler: WRANGLER });
      expect(built.warnings).toEqual([]);
      const fetchPage = serve(built);
      const response = await fetchPage("/app/de/checkout");
      expect(await response.text()).toBe("Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen");
      // The app's reader read them: German and the fallback's, for the entry's group and the page's.
      expect(Number(response.headers.get("x-reads"))).toBe(4);
    },
    TIMEOUT,
  );

  it(
    "keeps its words as code when the Worker's config names no assets binding",
    async () => {
      const built = await buildWorkerApp({
        worker: WORKER,
        wrangler: WRANGLER.replace(', "binding": "ASSETS"', ""),
      });
      expect(built.warnings).toEqual([
        expect.stringMatching(
          /This Workers build holds its words as code: its config \(wrangler\.jsonc\) names no static assets binding/u,
        ),
      ]);
      const server = [...filesOf(built.server).values()];
      for (const phrase of PHRASES) expect(server.some((code) => code.includes(phrase))).toBe(true);
      expect(server.some((code) => code.includes("cloudflare:workers"))).toBe(false);
    },
    TIMEOUT,
  );

  it.each([
    [
      { directory: "../client" },
      /resolved config \(wrangler\.json\) names no static assets binding/u,
    ],
    [{ directory: "../client", binding: "STATIC" }, /names the assets binding `STATIC`/u],
  ])(
    "fails when the resolved config of the Worker names another binding, or none (%j)",
    async (assets, message) => {
      // What `@cloudflare/vite-plugin` emits beside the Worker: its resolved config.
      const resolved: Plugin = {
        name: "test:resolved-config",
        generateBundle() {
          if (this.environment.name !== "ssr") return;
          this.emitFile({
            type: "asset",
            fileName: "wrangler.json",
            source: JSON.stringify({ assets }),
          });
        },
      };
      await expect(
        buildWorkerApp({ worker: WORKER, wrangler: WRANGLER, plugins: [resolved] }),
      ).rejects.toThrow(message);
    },
    TIMEOUT,
  );

  it(
    "keeps its words as code under a base that is a full URL, and says so",
    async () => {
      const built = await buildWorkerApp({
        worker: WORKER,
        wrangler: WRANGLER,
        base: "https://cdn.example/app/",
      });
      expect(built.warnings).toEqual([
        expect.stringMatching(/holds its words as code: `base` is a full URL/u),
      ]);
      const server = [...filesOf(built.server).values()];
      for (const phrase of PHRASES) expect(server.some((code) => code.includes(phrase))).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "loads in Node with a reader of the app's own: the Workers runtime is imported only to read",
    async () => {
      const built = await buildWorkerApp({ worker: WORKER, wrangler: WRANGLER });
      // As an app's own check of its built Worker does it: in Node, reading the client's files.
      readWordsWith(wordsFromDirectory(built.client));
      const module: unknown = await import(
        pathToFileURL(path.join(built.server, "worker.js")).href
      );
      if (!isWorkerModule(module)) throw new TypeError("no Worker");
      const response = await module.default.fetch(new Request("http://localhost/app/de/checkout"));
      await expect(response.text()).resolves.toBe(
        "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
      );
    },
    TIMEOUT,
  );

  it(
    'keeps its words as code with serverWords: "bundled"',
    async () => {
      const built = await buildWorkerApp({
        worker: WORKER,
        wrangler: WRANGLER,
        plugin: { serverWords: "bundled" },
      });
      const server = [...filesOf(built.server).values()];
      for (const phrase of PHRASES) expect(server.some((code) => code.includes(phrase))).toBe(true);
    },
    TIMEOUT,
  );
});
