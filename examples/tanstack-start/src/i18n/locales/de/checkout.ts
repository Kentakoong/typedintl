import { defineMessages, type TranslationOf } from "@typedintl/core";
import type checkout from "#locales/checkout";

export default defineMessages({
  stock: {
    check: "Lagerbestand prüfen",
    left: "Nur noch {count, plural, one {# Kartenleser} other {# Kartenleser}} übrig.",
  },
  title: "Kasse",
  summary: {
    items: "{count, plural, one {# Artikel} other {# Artikel}} im Warenkorb",
    total: "Summe: {amount, number}",
  },
  payment: {
    title: "Zahlung",
    card: {
      label: "Kartennummer",
      submit: "Jetzt bezahlen",
      errors: {
        required: "Gib deine Kartennummer ein.",
        expired: "Diese Karte ist vor {days, plural, one {# Tag} other {# Tagen}} abgelaufen.",
      },
    },
  },
}) satisfies TranslationOf<typeof checkout>;
