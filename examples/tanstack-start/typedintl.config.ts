import { defineConfig } from "@typedintl/core/config";

// Read by the app (`defineI18n({ config })`) and by the CLI (`typedintl check`).
export default defineConfig({
  locales: ["en", "de"], // the first is the default
  syntax: "icu",
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
  include: ["src/**/*.{ts,tsx}"],
  // The shop's name reads the same in every locale: `untranslated` skips it.
  // Error messages are looked up by code: `check` matches them against the registry instead.
  errors: { registry: "src/i18n/api-errors.ts", namespace: "errors" },
  rules: { untranslated: ["warning", { allow: ["Typed Shop"] }] },
  exclude: ["**/node_modules/**", "**/dist/**", "src/routeTree.gen.ts"],
});
