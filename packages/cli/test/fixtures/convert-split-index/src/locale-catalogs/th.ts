import { splitCatalog } from "@typedintl/core/split";

// The th catalogue index: one chunk per namespace.
export default splitCatalog(import.meta.glob("../locales/*/th.ts"));
