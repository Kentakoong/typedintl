import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "th"],
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
  include: ["src/**/*.{ts,tsx}"],
});
