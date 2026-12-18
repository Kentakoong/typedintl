import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "de"],
  catalogs: "src/locales/{locale}/{namespace}.ts",
});
