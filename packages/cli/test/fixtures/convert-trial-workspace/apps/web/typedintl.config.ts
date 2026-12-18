import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "th"],
  syntax: "icu",
  catalogs: [
    { pattern: "src/locales/{namespace}/{locale}.ts" },
    {
      pattern: "../../packages/kit/locales/{namespace}/{locale}.ts",
      mount: "kit",
      namespaces: ["kit.forms"],
    },
  ],
  include: ["src/**/*.{ts,tsx}"],
  // The tests are left out of the check, not out of the migration.
  exclude: ["**/*.test.ts"],
  ignoreUnused: ["kit.forms.email", "home.legacy"],
});
