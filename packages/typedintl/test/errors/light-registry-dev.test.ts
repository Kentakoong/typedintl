import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";

type ViteServer = Awaited<ReturnType<typeof createViteServer>>;
type ViteModule = NonNullable<Awaited<ReturnType<ViteServer["moduleGraph"]["getModuleByUrl"]>>>;

const SRC = resolve(import.meta.dirname, "../../src");

/**
 * What a Vite dev server serves for a registry module and the code that reads facts: the module
 * graph it builds for the entry, as the browser would request it, and the module as it runs.
 */
async function devGraph(
  entry: string,
  root: string,
): Promise<{ graph: string[]; module: Record<string, unknown> }> {
  const server = await createViteServer({
    root,
    configFile: false,
    appType: "custom",
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
    resolve: {
      alias: [
        {
          find: "@typedintl/shared",
          replacement: resolve(import.meta.dirname, "../../../shared/src/index.ts"),
        },
        {
          find: /^@typedintl\/core\/errors\/registry$/u,
          replacement: join(SRC, "errors/registry-entry.ts"),
        },
      ],
    },
  });
  try {
    await server.transformRequest(entry);
    const seen = new Set<string>();
    const walk = async (node: ViteModule | undefined): Promise<void> => {
      if (node?.id === undefined || node.id === null || seen.has(node.id)) return;
      seen.add(node.id);
      if (node.file !== null) await server.transformRequest(node.url);
      await Promise.all([...node.importedModules].map((next) => walk(next)));
    };
    await walk(await server.moduleGraph.getModuleByUrl(entry));
    return { graph: [...seen], module: await server.ssrLoadModule(entry) };
  } finally {
    await server.close();
  }
}

describe("Vite dev server", () => {
  it("serves a registry module and its facts reader without the error engine", async () => {
    const root = mkdtempSync(join(tmpdir(), "typedintl-dev-"));
    try {
      writeFileSync(
        join(root, "api-errors.ts"),
        [
          `import { defineErrors, errorFacts } from "@typedintl/core/errors/registry";`,
          `export const apiErrors = defineErrors({ name: "x", version: "1.0.0", domains: ["auth"], codes: { "auth.denied": { status: 403, "x-acme": { legacyCode: 3002 } } } } as const);`,
          `const denied = errorFacts(apiErrors, "auth.denied");`,
          `export const read = [denied?.status, denied?.extensions["x-acme"].legacyCode];`,
        ].join("\n"),
      );
      const { graph, module } = await devGraph("/api-errors.ts", root);
      expect(module["read"]).toEqual([403, 3002]);
      const errorsDir = join(SRC, "errors");
      const engine = [
        "client.ts",
        "problems.ts",
        "resolver.ts",
        "messages.ts",
        "serializer.ts",
        "registry/validate.ts",
        "registry/canonical.ts",
        "registry/decode.ts",
        "registry/format.ts",
        "adapters/",
        "index.ts",
      ];
      const leaked = graph.filter((id) =>
        engine.some((part) => id.startsWith(join(errorsDir, part))),
      );
      expect(leaked).toEqual([]);
      expect(graph.some((id) => id.endsWith("errors/define.ts"))).toBe(true);
      expect(graph.some((id) => id.endsWith("errors/registry/facts.ts"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
