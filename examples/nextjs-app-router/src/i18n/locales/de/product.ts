import { defineMessages, type TranslationOf } from "@typedintl/core";
import type product from "#locales/product";

export default defineMessages({
  title: "Produkt {id}",
  description: "Ein sehr gut typisiertes Produkt.",
}) satisfies TranslationOf<typeof product>;
