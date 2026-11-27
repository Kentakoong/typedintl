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
    neverBundle: [
      "@typedintl/shared",
      "fast-xml-parser",
      "oxc-parser",
      "typedintl",
      /^typedintl\//u,
      /^node:/u,
    ],
  },
});
