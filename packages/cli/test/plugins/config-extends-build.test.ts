import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createServer, normalizePath } from "vite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { typedintl } from "../../src/plugins/vite.js";
import {
  type AppBuild,
  buildApp,
  coreDist,
  fixtureCopy,
  filesWith,
  isRender,
  runBuilt,
  wordsFileRe,
} from "../helpers/namespace-build.js";

// A real `vite build` of an app whose config extends a workspace base (`extendConfig`, the form the
// app's runtime and the plugin both read): the plugin finds the catalogs and locales from the
// combined config, so the words are split and load per locale as with a plain config.

const TIMEOUT = 120_000;

/** A copy of the app whose package config extends a workspace base (the form an app writes). */
function extendingApp(): string {
  const root = fixtureCopy("vite-ns-app");
  writeFileSync(
    path.join(root, "typedintl.base.ts"),
    [
      'import { defineConfig } from "@typedintl/core/config";',
      "",
      "// A workspace's shared base: its locale floor, syntax and catalog layout.",
      "export default defineConfig({",
      '  locales: ["en", "de"],',
      '  requiredLocales: ["en", "de"],',
      '  syntax: "icu",',
      '  catalogs: "src/locales/{locale}/{namespace}.ts",',
      "});",
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(root, "typedintl.config.ts"),
    [
      'import { extendConfig } from "@typedintl/core/config";',
      'import base from "./typedintl.base";',
      "",
      'export default extendConfig(base, { include: ["src/**/*.ts"] });',
      "",
    ].join("\n"),
  );
  return root;
}

describe.skipIf(!existsSync(coreDist))("a config that extends a base (vite.build)", () => {
  let client: AppBuild;

  beforeAll(async () => {
    const root = extendingApp();
    client = await buildApp(root, { name: "extends" });
  }, TIMEOUT);

  it("builds with the base's catalogs and syntax, words split per locale", async () => {
    expect(client.warnings).toEqual([]);
    const german = filesWith(client, "Zur Kasse gehen");
    expect(german).toHaveLength(1);
    expect(german[0]).toMatch(wordsFileRe("de"));
    const render: unknown = await runBuilt(client, "main.js", "renderPage");
    if (!isRender(render)) throw new TypeError("no renderer");
    await expect(render("de", "checkout")).resolves.toBe(
      "Hallo Ada | Zur Kasse gehen | Jetzt 12 bezahlen",
    );
  });
});

describe("a config that extends a base (dev server)", () => {
  it(
    "serves the namespace definitions the combined config's catalogs name",
    async () => {
      const root = extendingApp();
      const server = await createServer({
        root,
        configFile: false,
        logLevel: "silent",
        appType: "custom",
        server: { middlewareMode: true, hmr: false, ws: false },
        plugins: [typedintl()],
      });
      try {
        const route = await server.transformRequest("/src/routes/checkout.ts");
        const use = normalizePath(path.join(root, "src/locales/en/checkout.ts"));
        expect(route?.code).toContain(`/@id/__x00__typedintl-ns:${use}`);
      } finally {
        await server.close();
      }
    },
    TIMEOUT,
  );

  it(
    "restarts when the base changes, not only the config file",
    async () => {
      // The path form of `extends`: the CLI reads the base, so the plugin can watch it.
      const root = fixtureCopy("vite-ns-app");
      rmSync(path.join(root, "typedintl.config.ts"));
      writeFileSync(
        path.join(root, "typedintl.base.json"),
        JSON.stringify({
          locales: ["en", "de"],
          syntax: "icu",
          catalogs: "src/locales/{locale}/{namespace}.ts",
          include: ["src/**/*.ts"],
        }),
      );
      writeFileSync(
        path.join(root, "typedintl.config.json"),
        '{"extends":"./typedintl.base.json"}',
      );
      const server = await createServer({
        root,
        configFile: false,
        logLevel: "silent",
        appType: "custom",
        server: { middlewareMode: true, hmr: false, ws: false },
        plugins: [typedintl()],
      });
      try {
        const restart = vi.spyOn(server, "restart").mockResolvedValue();
        // The plugin builds its setup, and adds its watches, on the first request.
        await server.transformRequest("/src/routes/checkout.ts");
        const base = path.join(root, "typedintl.base.json");
        server.watcher.emit("change", base);
        expect(restart).not.toHaveBeenCalled();
        writeFileSync(base, `${readFileSync(base, "utf8")}\n`);
        server.watcher.emit("change", base);
        expect(restart).toHaveBeenCalledOnce();
      } finally {
        await server.close();
      }
    },
    TIMEOUT,
  );
});
