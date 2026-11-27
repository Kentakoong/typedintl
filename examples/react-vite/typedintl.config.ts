import { defineConfig } from "typedintl/config";

// Read by the app (`defineI18n({ config })`) and by the CLI (`typedintl check` and `compile`).
export default defineConfig({
  locales: ["en", "de"], // the first is the default
  syntax: "icu",
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
  lazy: ["checkout"], // loaded on demand, not with the locale
  include: ["src/**/*.{ts,tsx}"],
  exclude: ["**/node_modules/**", "**/dist/**", "src/i18n/icu.compiled.ts"],
  compileOut: "src/i18n/icu.compiled.ts",
  // `errors.*` messages are looked up by code: `check` matches them against the registry instead.
  // A sibling package of the workspace: the CLI loads modules from anywhere inside the workspace.
  errors: { registry: "../api-contract/src/errors.ts" },
});
