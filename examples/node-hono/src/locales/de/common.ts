import type { LocaleShape } from "typedintl";
import type { common as enCommon } from "../en/common.ts";

export const common: LocaleShape<typeof enCommon> = {
  greeting: "Hallo, {name}!",
  cart: "{count, plural, =0 {Dein Warenkorb ist leer} one {# Artikel in deinem Warenkorb} other {# Artikel in deinem Warenkorb}}",
};
