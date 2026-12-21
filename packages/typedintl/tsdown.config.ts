import { defineConfig } from "tsdown";
import pkg from "./package.json" with { type: "json" };

// package.json is the single source of the version string baked into the build.
const { version } = pkg;

export default defineConfig({
  entry: {
    "core/index": "src/core/index.ts",
    "config/index": "src/config/index.ts",
    "intl/index": "src/intl/index.ts",
    "server/index": "src/server/index.ts",
    "server/hono/index": "src/server/hono/index.ts",
    "seo/index": "src/seo/index.ts",
    "trust/index": "src/trust/index.ts",
    "tabs/index": "src/tabs/index.ts",
    "syntax/icu/index": "src/syntax/icu/index.ts",
    "syntax/icu/runtime/index": "src/syntax/icu/runtime/index.ts",
    "syntax/icu/precompiled/index": "src/syntax/icu/precompiled/index.ts",
    "syntax/icu/build/index": "src/syntax/icu/build/index.ts",
    "syntax/i18next/index": "src/syntax/i18next/index.ts",
    "providers/react/index": "src/providers/react/index.ts",
    "providers/next/server": "src/providers/next/server.ts",
    "providers/next/client": "src/providers/next/client.ts",
    "providers/next/proxy": "src/providers/next/proxy.ts",
    // Its own module with "use client": the server entry imports it as a Client Component.
    "providers/next/words": "src/providers/next/words.ts",
    "providers/tanstack-start/index": "src/providers/tanstack-start/index.ts",
    "namespace/index": "src/namespace/index.ts",
    "namespace/chunks/index": "src/namespace/chunks/index.ts",
    // Internal (not public API): what the CLI and the build plugins import.
    "internal/index": "src/internal/index.ts",
    "errors/index": "src/errors/index.ts",
    // The registry module and its synchronous readers, without the error client (see `errors`).
    "errors/registry/index": "src/errors/registry-entry.ts",
    "forms/index": "src/forms/index.ts",
    "testing/index": "src/testing/index.ts",
  },
  format: ["esm"],
  define: { __TYPEDINTL_VERSION__: JSON.stringify(version) },
  tsconfig: "tsconfig.build.json",
  dts: true,
  clean: true,
  fixedExtension: false,
  deps: {
    neverBundle: [
      "@formatjs/icu-messageformat-parser",
      "cookie",
      "react",
      "react-dom",
      "next",
      /^next\//u,
      "zod",
      /^zod\//u,
      /^node:/u,
      // Kept as an import of the "use client" entry (React Server Components send it as a
      // Client Component), never inlined into the server entry.
      "./words.js",
    ],
  },
});
