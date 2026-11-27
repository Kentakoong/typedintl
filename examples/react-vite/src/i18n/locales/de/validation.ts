import type { LocaleShape } from "typedintl";
import type { validation as enValidation } from "../en/validation";

export const validation: LocaleShape<typeof enValidation> = {
  invalid_type: "Dieses Feld ist erforderlich.",
  invalid_email: "Gib eine gültige E-Mail-Adresse ein.",
  too_small: "Muss mindestens {minimum} Zeichen lang sein.",
};
