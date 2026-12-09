import { defineConfig } from "@typedintl/core/config";

// Read by the app (`defineI18n({ config })`), the CLI (`typedintl check`) and the Vite plugin.
export default defineConfig({
  locales: ["en", "de"], // the first is the default
  syntax: "icu",
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
  lazy: ["checkout"], // loaded on demand, not with the locale
  include: ["src/**/*.{ts,tsx}"],
  // `errors.*` messages are looked up by code: `check` matches them against the registry instead.
  // A sibling package of the workspace: the CLI loads modules from anywhere inside the workspace.
  errors: { registry: "../api-contract/src/errors.ts" },
});
