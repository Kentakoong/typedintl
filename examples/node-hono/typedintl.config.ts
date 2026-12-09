import { defineConfig } from "@typedintl/core/config";

// Read by the app (`defineI18n({ config })`) and by the CLI (`typedintl check`).
export default defineConfig({
  locales: ["en", "de"], // the first is the default
  syntax: "icu",
  catalogs: "src/locales/{locale}/{namespace}.ts",
  include: ["src/**/*.ts"],
  // `errors.*` messages are looked up by code: `check` matches them against the registry instead.
  // A sibling package of the workspace: the CLI loads modules from anywhere inside the workspace.
  errors: { registry: "../api-contract/src/errors.ts" },
});
