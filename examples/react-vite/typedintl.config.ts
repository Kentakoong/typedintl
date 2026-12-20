import { defineConfig } from "@typedintl/core/config";

// Read by the app (`defineI18n({ config })`), the CLI (`typedintl check`) and the Vite plugin.
export default defineConfig({
  // The first is the default. `de-CH` is sparse on purpose: it translates only what differs from
  // `de` (the `home` namespace); every other namespace falls back to `de`, its parent.
  locales: ["en", "de", "de-CH"],
  syntax: "icu",
  catalogs: "src/i18n/locales/{locale}/{namespace}.ts",
  include: ["src/**/*.{ts,tsx}"],
  // The shop's name reads the same in every locale: `untranslated` skips it.
  rules: { untranslated: ["warning", { allow: ["Typed Shop"] }] },
  // Rules of the app's own, loaded by the CLI alone, so they stay out of the bundle.
  customRules: "./typedintl.rules.ts",
  // Error messages are looked up by code, in `errors` then `errorWords`: `check` matches them
  // against the registry instead. The registry extends the API's, from a sibling package of the
  // workspace: the CLI loads modules from anywhere inside the workspace.
  errors: { registry: "src/i18n/app-errors.ts", namespace: ["errors", "errorWords"] },
});
