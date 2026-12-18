import { type TranslationOf, defineMessages } from "@typedintl/core";
import type address from "#locales/forms/address";

export default defineMessages({
  legend: "Lieferadresse",
  street: "Straße",
  city: "Ort",
  errors: {
    required: "{field} fehlt noch.",
    tooLong: "Höchstens {max, number} Zeichen.",
  },
}) satisfies TranslationOf<typeof address>;
