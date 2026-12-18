import type { LocaleShape } from "@typedintl/core";
import type en from "../en/common.ts";

export default {
  greeting: "Hallo, {name}!",
  cart: "{count, plural, =0 {Dein Warenkorb ist leer} one {# Artikel in deinem Warenkorb} other {# Artikel in deinem Warenkorb}}",
} satisfies LocaleShape<typeof en>;
