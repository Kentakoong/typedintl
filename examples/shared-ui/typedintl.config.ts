import { defineConfig } from "@typedintl/core/config";

// The package's own config: its namespaces are namespaces of every app that imports them. The
// namespace comes first in the path, so a namespace can nest (`forms/address` is `forms.address`).
export default defineConfig({
  locales: ["en", "de"],
  syntax: "icu",
  catalogs: "src/locales/{namespace}/{locale}.ts",
  include: ["src/**/*.{ts,tsx}"],
  // Calls of `useUiTranslations` are translation hooks too: their keys are checked.
  translationHooks: ["useUiTranslations"],
});
