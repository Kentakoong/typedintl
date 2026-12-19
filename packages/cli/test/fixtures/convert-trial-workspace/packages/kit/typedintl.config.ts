import { defineConfig } from "@typedintl/core/config";

export default defineConfig({
  locales: ["en", "th"],
  syntax: "icu",
  catalogs: "locales/{namespace}/{locale}.ts",
  // Spans the app's shared folder and the other packages too: each file is converted once, as
  // its own package's.
  include: ["src/**/*.{ts,tsx}", "../../apps/web/src/shared/**/*.ts", "../*/src/**/*.ts"],
});
