import type { TranslationOf } from "@typedintl/core";
import type product from "#locales/product";

export default {
  title: "Produkt {id}",
  description: "Ein sehr gut typisiertes Produkt.",
} satisfies TranslationOf<typeof product>;
