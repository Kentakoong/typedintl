import type { TranslationOf } from "@typedintl/core";
import { errorMessages } from "@typedintl/core/errors";
import type errorWords from "#locales/errorWords";
import { appErrors } from "../../app-errors";

export default errorMessages(appErrors, "icu", { part: true })({
  enums: { length_unit: { characters: "Zeichen", items: "Einträge" } },
  generic: {
    client: "Das hat nicht geklappt. Prüfe die Eingaben und versuche es erneut.",
    server: "Bei {appName} ist etwas schiefgelaufen.",
    network: "Du scheinst offline zu sein.",
  },
  support: "Fehler-ID: {id}",
}) satisfies TranslationOf<typeof errorWords>;
