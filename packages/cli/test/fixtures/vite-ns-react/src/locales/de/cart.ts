import type { TranslationOf } from "@typedintl/core";
import type cart from "#locales/cart";

export default {
  title: "Dein Warenkorb",
  summary: { total: { label: "Summe {amount}" }, items: "{count} Artikel" },
} satisfies TranslationOf<typeof cart>;
