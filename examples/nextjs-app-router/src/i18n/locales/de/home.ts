import type { LocaleShape } from "@typedintl/core";
import type { home as enHome } from "../en/home";

export const home: LocaleShape<typeof enHome> = {
  title: "Willkommen zurück, {name}",
  subtitle: "Dein Shop auf einen Blick.",
  inbox:
    "{count, plural, =0 {Keine neuen Nachrichten} one {# neue Nachricht} other {# neue Nachrichten}}",
  terms: "Wenn du fortfährst, akzeptierst du die <link>Nutzungsbedingungen</link>.",
  actions: { add: "Nachricht hinzufügen", clear: "Leeren" },
};
