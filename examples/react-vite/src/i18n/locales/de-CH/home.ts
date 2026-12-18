import { type TranslationOf, defineMessages } from "@typedintl/core";
import type home from "#locales/home";

// Only the namespaces that differ from `de` have a `de-CH` file; the others load from `de`.
export default defineMessages({
  title: "Grüezi, {name}",
  subtitle: "Dein Laden auf einen Blick.",
  inbox:
    "{count, plural, =0 {Keine neuen Nachrichten} one {# neue Nachricht} other {# neue Nachrichten}}",
  terms: "Wenn du weitermachst, akzeptierst du die <link>Nutzungsbedingungen</link>.",
  actions: { add: "Nachricht hinzufügen", clear: "Leeren" },
}) satisfies TranslationOf<typeof home>;
