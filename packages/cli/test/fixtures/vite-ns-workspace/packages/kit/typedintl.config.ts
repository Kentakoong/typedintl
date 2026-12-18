import { defineConfig } from "@typedintl/core/config";

// The package's own config: its catalogs are namespaces of every app that imports them.
export default defineConfig({ locales: ["en", "de"], catalogs: "locales/{locale}/{namespace}.ts" });
