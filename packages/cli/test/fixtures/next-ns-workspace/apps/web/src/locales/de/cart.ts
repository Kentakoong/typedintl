import { type TranslationOf, defineMessages } from "@typedintl/core";
import type cart from "#locales/cart";

export default defineMessages({ empty: "Dein Warenkorb ist leer" }) satisfies TranslationOf<
  typeof cart
>;
