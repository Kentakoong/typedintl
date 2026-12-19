import type { TranslationOf } from "@typedintl/core";
import type shop from "#locales/shop";

export default {
  cart: { title: "Dein Warenkorb", empty: { label: "Hier ist nichts" } },
} satisfies TranslationOf<typeof shop>;
