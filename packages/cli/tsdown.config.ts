import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    bin: "src/bin.ts",
  },
  format: ["esm"],
  dts: true,
  clean: true,
  fixedExtension: false,
  deps: {
    neverBundle: ["@typedintl/shared", "oxc-parser", "typedintl", /^typedintl\//, /^node:/],
  },
});
