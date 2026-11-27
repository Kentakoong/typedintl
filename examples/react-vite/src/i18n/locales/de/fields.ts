import type { LocaleShape } from "typedintl";
import type { fields as enFields } from "../en/fields";

export const fields: LocaleShape<typeof enFields> = { email: "E-Mail", password: "Passwort" };
