import { defineConfig } from "tsdown";
import pkg from "./package.json" with { type: "json" };

// package.json is the single source of the version string baked into the build.
const { version } = pkg;

export default defineConfig({
  entry: {
    index: "src/index.ts",
    bin: "src/bin.ts",
  },
  format: ["esm"],
  define: { __TYPEDINTL_CLI_VERSION__: JSON.stringify(version) },
  tsconfig: "tsconfig.build.json",
  dts: true,
  clean: true,
  fixedExtension: false,
  deps: {
    neverBundle: ["fast-xml-parser", "oxc-parser", "typedintl", /^typedintl\//u, /^node:/u],
  },
});
