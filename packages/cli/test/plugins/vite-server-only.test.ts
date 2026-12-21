import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { describe, expect, it } from "vitest";
import { buildApp, coreDist, fixtureCopy, serveApp } from "../helpers/namespace-build.js";

// A route imports a module whose server-only code the framework strips from the browser's code
// (a server function), and which imports a server-only module (one the framework denies the
// browser). Walking the route's imports for the words it reads must follow the browser's code, as
// the build does: loading that server-only module trips the framework's import protection.

const TIMEOUT = 120_000;
const stubs = (root: string) => ({
  "@tanstack/react-router": path.join(root, "src/stub/tanstack.ts"),
  "react-router": path.join(root, "src/stub/react-router.ts"),
});

/** A server-only module: the browser's build denies it, as `server-only` markers do. */
const SECRET = [
  "// server-only",
  'import checkout from "#locales/checkout";',
  'import { i18n } from "./i18n";',
  'export const stockSecret = i18n.intl.t.scope(checkout)("title") + "-warehouse-key";',
  "",
].join("\n");

/** A module of server functions: the server keeps its code, the browser's gets a stub. */
const SERVER_FN = [
  'import { stockSecret } from "./secret";',
  "export const stockNote = (): string => stockSecret;",
  "",
].join("\n");

/** Mimics a framework: server functions are stubs in the browser, server-only modules denied. */
function serverOnlyFramework(): Plugin {
  return {
    name: "test:server-only",
    enforce: "pre",
    transform(code, id) {
      if (this.environment.name !== "client") return null;
      if (code.includes("// server-only")) {
        this.error(`[import-protection] Import denied in client environment: ${id}`);
      }
      if (id.endsWith("/src/server-fn.ts")) return 'export const stockNote = () => "rpc";\n';
      return null;
    },
  };
}

/** The fixture whose checkout route calls a server function that imports a server-only module. */
function withServerFunction(): string {
  const root = fixtureCopy("vite-ns-routes");
  writeFileSync(path.join(root, "src/secret.ts"), SECRET);
  writeFileSync(path.join(root, "src/server-fn.ts"), SERVER_FN);
  const route = path.join(root, "src/routes/checkout.ts");
  writeFileSync(
    route,
    readFileSync(route, "utf8")
      .replace(
        'import { deliveryNote } from "../words";',
        'import { stockNote } from "../server-fn";\nimport { deliveryNote } from "../words";',
      )
      .replace(
        "({ note: deliveryNote(params.locale) })",
        "({ note: deliveryNote(params.locale), stock: stockNote() })",
      ),
  );
  return root;
}

describe.skipIf(!existsSync(coreDist))("a route that calls a server function (vite.build)", () => {
  it(
    "browser build: its server-only imports are never loaded, and its reads are the same",
    async () => {
      const root = withServerFunction();
      const run = await buildApp(root, {
        name: "client",
        entry: "src/server.ts",
        alias: stubs(root),
        plugins: [serverOnlyFramework()],
      });
      const entry = run.files.get("server.js") ?? "";
      expect(entry).not.toContain("warehouse-key");
      const call =
        /routeReads\(Route\$?\d*,\s*\{\s*loader:\s*\[([\w$]+)\],\s*head:\s*\[[\w$]+\]\s*\},\s*\[[\w$]+\.group\("typedintl-\*-(\w+)"\)\]\)/u.exec(
          entry,
        );
      expect(call).not.toBeNull();
    },
    TIMEOUT,
  );
});

/** The `routeReads(...)` call a served route got: which namespaces its options wait for. */
const readsOf = (code: string | undefined): string =>
  /__typedintl_routeReads\(Route, \{[^}]*\}, \[[^\]]*\]\);/u.exec(code ?? "")?.[0] ?? "";

describe.skipIf(!existsSync(coreDist))("a route that calls a server function (vite dev)", () => {
  it(
    "the browser's code is served with the same reads, and the server-only module is never loaded",
    async () => {
      const plain = fixtureCopy("vite-ns-routes");
      const expected = await serveApp("vite", plain, {
        plugins: [{ name: "test:stubs", config: () => ({ resolve: { alias: stubs(plain) } }) }],
      });
      const baseline = readsOf(
        (await expected.environments.client.transformRequest("/src/routes/checkout.ts"))?.code,
      );
      expect(baseline).not.toBe("");

      const root = withServerFunction();
      const server = await serveApp("vite", root, {
        plugins: [
          { name: "test:stubs", config: () => ({ resolve: { alias: stubs(root) } }) },
          serverOnlyFramework(),
        ],
      });
      const served = await server.environments.client.transformRequest("/src/routes/checkout.ts");
      expect(readsOf(served?.code)).toBe(baseline);
    },
    TIMEOUT,
  );
});
