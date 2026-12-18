import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "de"],
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
  lazy: ["cart"], // loaded on demand, not with the locale
  include: ["src/**/*.{ts,tsx}"],
});
