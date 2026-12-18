import { defineMessages, type TranslationOf } from "@typedintl/core";
import type common from "#locales/common";

export default defineMessages({
  greeting: "Hallo, {name}!",
  cart: "{count, plural, =0 {Dein Warenkorb ist leer} one {# Artikel in deinem Warenkorb} other {# Artikel in deinem Warenkorb}}",
}) satisfies TranslationOf<typeof common>;
