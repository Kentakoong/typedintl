import type { LocaleShape } from "@typedintl/core";
import type * as en from "../en";

export const cart = {
  items: "{count, plural, one {# Artikel} other {# Artikel}}",
} satisfies LocaleShape<typeof en.cart>;
