import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "th"],
  syntax: "icu",
  catalogs: [
    { pattern: "src/locales/{namespace}/{locale}.ts" },
    { pattern: "src/legacy/{locale}/{namespace}.json" },
    {
      pattern: "../../packages/kit/locales/{namespace}/{locale}.ts",
      mount: "kit",
      namespaces: ["kit.forms"],
    },
  ],
  catalogTypes: "src/typedintl-catalogs.d.ts",
  translationHooks: ["usePageTranslations"],
  include: ["src/**/*.{ts,tsx}"],
});
