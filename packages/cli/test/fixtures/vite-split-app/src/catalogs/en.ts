import { splitCatalog } from "@typedintl/core/split";

// One index chunk per locale: its `import()`s are the locale's namespace chunks.
export default splitCatalog(import.meta.glob("../locales/**/en.ts"), {
  pattern: "locales/{namespace}/{locale}.ts",
  locale: "en",
});
