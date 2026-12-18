import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "th"],
  defaultLocale: "th",
  syntax: "icu",
  catalogs: "src/locales/{namespace}/{locale}.ts",
  include: ["src/**/*.{ts,tsx}"],
});
