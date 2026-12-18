import { splitCatalog } from "@typedintl/core/split";

// The en catalogue index: one chunk per namespace.
export default splitCatalog(import.meta.glob("../locales/*/en.ts"));
