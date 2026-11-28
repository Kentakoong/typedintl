import { defineConfig } from "tsdown";
import pkg from "./package.json" with { type: "json" };

// package.json is the single source of the version string baked into the build.
const { version } = pkg;

export default defineConfig({
  entry: {
    index: "src/index.ts",
    bin: "src/bin.ts",
    // Scan workers import this entry alone, not the whole CLI index.
    scanner: "src/scanner.ts",
    vite: "src/vite.ts",
    next: "src/next.ts",
    "next-loader": "src/next-loader.ts",
  },
  format: ["esm"],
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
      "typedintl",
      /^typedintl\//u,
      /^node:/u,
    ],
  },
});
