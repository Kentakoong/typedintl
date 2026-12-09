import { defineConfig } from "@typedintl/core/config";

// Read by the app (`defineI18n({ config })` in src/i18n/index.ts) and by the CLI (`typedintl check`).
export default defineConfig({
  locales: ["en", "de"], // the first is the default
  syntax: "icu",
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
  include: ["src/**/*.{ts,tsx}"],
  dynamicPrefixes: ["common.language."],
});
