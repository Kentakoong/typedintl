import { type TranslationOf, defineMessages } from "@typedintl/core";
import type shop from "#locales/shop";

export default defineMessages({
  cart: { title: "Dein Warenkorb", empty: { label: "Hier ist nichts" } },
}) satisfies TranslationOf<typeof shop>;
