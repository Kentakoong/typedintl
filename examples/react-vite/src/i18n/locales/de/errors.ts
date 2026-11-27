import type { LocaleShape } from "typedintl";
import type { errors as enErrors } from "../en/errors";

export const errors: LocaleShape<typeof enErrors> = {
  unknown: "Etwas ist schiefgelaufen.",
  http: { "500": "Unser Server hatte ein Problem. Bitte versuche es erneut." },
  validation: {
    failed: "Bitte korrigiere die markierten Felder.",
    email_taken: "{field} ist bereits registriert.",
  },
};
