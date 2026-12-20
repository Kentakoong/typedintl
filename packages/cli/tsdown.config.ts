import { defineConfig } from "tsdown";
import pkg from "./package.json" with { type: "json" };

// package.json is the single source of the version string baked into the build.
const { version } = pkg;

export default defineConfig({
  entry: {
    index: "src/index.ts",
    bin: "src/bin.ts",
    // Scan workers import this entry alone, not the whole CLI index.
    scanner: "src/check/scanner.ts",
    // Not in the package `exports`: the scale tests import it by path to drive the worker pool.
    "scan-worker": "src/check/scan-worker.ts",
    vite: "src/plugins/vite.ts",
    next: "src/plugins/next.ts",
    "next-loader": "src/plugins/next-loader.ts",
    // `node --import @typedintl/cli/register`: module hooks for namespaces.
    register: "src/register/index.ts",
  },
  format: ["esm"],
  // Generated-code runtimes are real `.py` / `.go` source files, inlined as strings.
  loader: { ".py": "text", ".go": "text" },
  define: { __TYPEDINTL_CLI_VERSION__: JSON.stringify(version) },
  tsconfig: "tsconfig.build.json",
  dts: true,
  clean: true,
  fixedExtension: false,
  deps: {
    neverBundle: [
      "fast-xml-parser",
      "magic-string",
      "oxc-parser",
      "vite",
      "@typedintl/core",
      /^@typedintl\/core\//u,
      /^node:/u,
    ],
  },
});
