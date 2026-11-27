import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    "core/index": "src/core/index.ts",
    "intl/index": "src/intl/index.ts",
    "server/index": "src/server/index.ts",
    "seo/index": "src/seo/index.ts",
    "syntax/icu/index": "src/syntax/icu/index.ts",
    "syntax/i18next/index": "src/syntax/i18next/index.ts",
    "providers/react/index": "src/providers/react/index.ts",
    "providers/next/server": "src/providers/next/server.ts",
    "providers/next/client": "src/providers/next/client.ts",
    "errors/index": "src/errors/index.ts",
    "forms/index": "src/forms/index.ts",
  },
  format: ["esm"],
  dts: true,
  clean: true,
  fixedExtension: false,
  deps: {
    neverBundle: [
      "@typedintl/shared",
      "@formatjs/icu-messageformat-parser",
      "@formatjs/intl-localematcher",
      "cookie",
      "react",
      "react-dom",
      "next",
      /^next\//u,
      "zod",
      /^zod\//u,
      /^node:/u,
    ],
  },
});
