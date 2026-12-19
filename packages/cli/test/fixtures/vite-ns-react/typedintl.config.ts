import { defineConfig } from "@typedintl/core/config";

// Thai is sparse: it has no `account` namespace, which falls back to English.
export default defineConfig({
  locales: ["en", "de", "th"],
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
});
