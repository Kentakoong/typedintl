import { defineConfig } from "@typedintl/core/config";

// Thai is sparse: it has no `shop` namespace, which falls back to English.
export default defineConfig({
  locales: ["en", "de", "th"],
  catalogs: "src/locales/{locale}/{namespace}.ts",
});
