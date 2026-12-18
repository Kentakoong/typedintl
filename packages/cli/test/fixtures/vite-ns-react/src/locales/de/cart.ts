import { type TranslationOf, defineMessages } from "@typedintl/core";
import type cart from "#locales/cart";

export default defineMessages({
  title: "Dein Warenkorb",
  summary: { total: { label: "Summe {amount}" }, items: "{count} Artikel" },
}) satisfies TranslationOf<typeof cart>;
