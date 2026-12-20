import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "fr"],
  catalogs: "src/locales/{locale}.ts",
  syntax: "icu",
});
