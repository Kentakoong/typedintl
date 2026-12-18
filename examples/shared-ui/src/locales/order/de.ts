import { type TranslationOf, defineMessages } from "@typedintl/core";
import type order from "#locales/order";

export default defineMessages({
  heading: "Deine Bestellung",
  status:
    "{status, select, pending {Wartet auf Zahlung} shipped {Unterwegs} delivered {Zugestellt} other {Unbekannt}}",
  items: "{count, plural, =0 {Keine Artikel} one {# Artikel} other {# Artikel}}",
  next: "Nächster Schritt",
  help: "Fragen? <help>Schreib dem Kundendienst</help>.",
}) satisfies TranslationOf<typeof order>;
