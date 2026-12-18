import { defineMessages, type TranslationOf } from "@typedintl/core";
import type home from "#locales/home";

export default defineMessages({
  title: "Willkommen zurück, {name}",
  subtitle: "Dein Shop auf einen Blick.",
  inbox:
    "{count, plural, =0 {Keine neuen Nachrichten} one {# neue Nachricht} other {# neue Nachrichten}}",
  terms: "Wenn du fortfährst, akzeptierst du die <link>Nutzungsbedingungen</link>.",
  actions: { add: "Nachricht hinzufügen", clear: "Leeren" },
}) satisfies TranslationOf<typeof home>;
