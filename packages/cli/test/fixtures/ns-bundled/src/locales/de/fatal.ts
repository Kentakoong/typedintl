import type { TranslationOf } from "@typedintl/core";
import type fatal from "#locales/fatal";

export default {
  title: "Etwas ist kaputt",
  retry: "Versuche es noch einmal, {name}",
  fallback: "(kein Text)",
} satisfies TranslationOf<typeof fatal>;
