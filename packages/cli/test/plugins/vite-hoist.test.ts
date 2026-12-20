import path from "node:path";
import { describe, expect, it } from "vitest";
import { hoistPlugin } from "../../src/plugins/vite-namespaces.js";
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
