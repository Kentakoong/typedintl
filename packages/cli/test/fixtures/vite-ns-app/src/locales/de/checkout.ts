import { type TranslationOf, defineMessages } from "@typedintl/core";
import type checkout from "#locales/checkout";

export default defineMessages({
  title: "Zur Kasse gehen",
  payment: { submit: "Jetzt {amount, number} bezahlen" },
}) satisfies TranslationOf<typeof checkout>;
