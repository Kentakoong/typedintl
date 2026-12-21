import type { TranslationOf } from "@typedintl/core";
import { errorMessages } from "@typedintl/core/errors";
import type errors from "#locales/errors";
import type { apiErrors } from "../../api-errors";

export default errorMessages<typeof apiErrors, "icu">()({
  cart: {
    limit: {
      message: "Du kannst höchstens {max, number} Artikel hinzufügen.",
      title: "Warenkorb voll",
    },
    busy: { message: "Der Warenkorb ist beschäftigt. Versuche es gleich noch einmal." },
  },
  generic: {
    client: { message: "Das hat nicht geklappt. Prüfe die Eingaben und versuche es erneut." },
    server: { message: "Bei uns ist etwas schiefgelaufen." },
    network: { message: "Du scheinst offline zu sein." },
  },
  support: "Fehler-ID: {id}",
}) satisfies TranslationOf<typeof errors>;
