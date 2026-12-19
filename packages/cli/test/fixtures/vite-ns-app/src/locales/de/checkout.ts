import type { TranslationOf } from "@typedintl/core";
import type checkout from "#locales/checkout";

export default {
  title: "Zur Kasse gehen",
  payment: { submit: "Jetzt {amount, number} bezahlen" },
} satisfies TranslationOf<typeof checkout>;
