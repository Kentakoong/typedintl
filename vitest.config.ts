import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Map the package's own name (and each public subpath) to src so tests never hit stale dist.
const packageEntries: Record<string, string> = {
  "": "core/index.ts",
  "/config": "config/index.ts",
  "/intl": "intl/index.ts",
  "/server": "server/index.ts",
  "/server/hono": "server/hono/index.ts",
  "/seo": "seo/index.ts",
  "/trust": "trust/index.ts",
  "/tabs": "tabs/index.ts",
  "/syntax/icu": "syntax/icu/index.ts",
  "/syntax/icu/runtime": "syntax/icu/runtime/index.ts",
  "/syntax/icu/precompiled": "syntax/icu/precompiled/index.ts",
  "/syntax/icu/build": "syntax/icu/build/index.ts",
  "/syntax/i18next": "syntax/i18next/index.ts",
  "/providers/react": "providers/react/index.ts",
  "/providers/next": "providers/next/client.ts",
  "/providers/next/proxy": "providers/next/proxy.ts",
  "/providers/tanstack-start": "providers/tanstack-start/index.ts",
  "/namespace/chunks": "namespace/chunks/index.ts",
  "/namespace": "namespace/index.ts",
  "/internal": "internal/index.ts",
  "/errors/registry": "errors/registry-entry.ts",
  "/errors": "errors/index.ts",
  "/forms": "forms/index.ts",
  "/testing": "testing/index.ts",
};

/** Version from a package's package.json, as baked in by its tsdown `define`. */
function packageVersion(dir: string): string {
  const pkg: unknown = JSON.parse(
    readFileSync(new URL(`./packages/${dir}/package.json`, import.meta.url), "utf8"),
  );
  if (typeof pkg !== "object" || pkg === null || !("version" in pkg)) return "";
  return typeof pkg.version === "string" ? pkg.version : "";
}

/**
 * The CLI's generated-code runtimes are real `.py` and `.go` source files under
 * `packages/cli/src/codegen`, imported as text, as tsdown's `loader` does in the build.
 */
const sourceAsText = {
  name: "typedintl:source-as-text",
  enforce: "pre" as const,
  load(id: string): string | undefined {
    if (!/\/packages\/cli\/src\/codegen\/.+\.(?:py|go)$/u.test(id)) return undefined;
    return `export default ${JSON.stringify(readFileSync(id, "utf8"))};`;
  },
};

export default defineConfig({
  plugins: [sourceAsText],
  define: {
    __TYPEDINTL_VERSION__: JSON.stringify(packageVersion("typedintl")),
    __TYPEDINTL_CLI_VERSION__: JSON.stringify(packageVersion("cli")),
  },
  resolve: {
    alias: [
      {
        find: "@typedintl/shared",
        replacement: fileURLToPath(new URL("./packages/shared/src/index.ts", import.meta.url)),
      },
      ...Object.entries(packageEntries).map(([subpath, entry]) => ({
        find: new RegExp(`^@typedintl/core${subpath}$`, "u"),
        replacement: fileURLToPath(new URL(`./packages/typedintl/src/${entry}`, import.meta.url)),
      })),
    ],
  },
  test: {
    include: [
      "packages/*/test/**/*.test.{ts,tsx}",
      "scripts/**/*.test.ts",
      "benchmarks/src/**/*.test.ts",
    ],
    // Heavy scaling, memory, soak and multi-worker tests run with `pnpm test:scale`.
    // A fixture's own tests run inside the tests that use the fixture, under its config.
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      ".claude/**",
      "**/*.scale.test.ts",
      "packages/*/test/fixtures/**",
    ],
    typecheck: {
      include: ["packages/*/test/**/*.test-d.ts"],
      tsconfig: "./tsconfig.vitest.json",
    },
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**"],
      thresholds: { lines: 89, branches: 73, statements: 86, functions: 92 },
    },
  },
});
