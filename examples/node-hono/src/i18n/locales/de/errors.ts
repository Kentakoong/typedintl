import type { LocaleShape } from "typedintl";
import type { errors as enErrors } from "../en/errors.ts";

export const errors: LocaleShape<typeof enErrors> = {
  unknown: "Etwas ist schiefgelaufen.",
  http: {
    "404": "Wir haben nicht gefunden, wonach du gesucht hast.",
    "500": "Unser Server hatte ein Problem.",
  },
  validation: {
    failed: "Einige Felder sind ungültig.",
    invalid_format: "{field} hat ein ungültiges Format.",
    too_small: "{field} muss mindestens {minimum} Zeichen lang sein.",
    invalid_type: "{field} ist erforderlich.",
  },
};
