import type { TranslationOf } from "@typedintl/core";
import { errorMessages } from "@typedintl/core/errors";
import type errors from "#locales/errors";
import { appErrors } from "../../app-errors";

// Checked against the contract like the English catalog: a stale code, an undeclared {param} or a
// wrong placeholder type is a compile error naming the key; a missing one fails `satisfies`.
export default errorMessages(appErrors, "icu", { part: true })({
  auth: {
    email_taken: {
      message: "{email} ist bereits registriert.",
      title: "E-Mail bereits registriert",
    },
  },
  credits: {
    not_found: { message: "Wir haben das Guthabenkonto {id} nicht gefunden." },
    insufficient: {
      message:
        "Du brauchst {required, plural, one {# Guthaben} other {# Guthaben}}, hast aber {balance}.",
    },
  },
  validation: {
    failed: { message: "Bitte korrigiere die markierten Felder." },
    required: { message: "Dieses Feld ist erforderlich." },
    min: { message: "Muss mindestens {min, number} sein." },
    max: { message: "Darf höchstens {max, number} sein." },
    greater_than: { message: "Muss größer als {min, number} sein." },
    less_than: { message: "Muss kleiner als {max, number} sein." },
    min_date: { message: "Darf nicht vor {min} liegen." },
    max_date: { message: "Darf nicht nach {max} liegen." },
    min_length: {
      message: "Muss mindestens {min, plural, one {# Zeichen} other {# Zeichen}} lang sein.",
    },
    max_length: {
      message: "Darf höchstens {max, plural, one {# Zeichen} other {# Zeichen}} lang sein.",
    },
    length: { message: "Muss genau {length} lang sein." },
    one_of: { message: "Wähle eines von {values}." },
    format: { message: "Gib {format} im richtigen Format ein." },
    type: { message: "Erwartet wurde {expected}." },
  },
  request: {
    malformed: { message: "Die Anfrage war fehlerhaft." },
    not_found: { message: "Nicht gefunden." },
    body_too_large: { message: "Die Anfrage ist zu groß." },
  },
}) satisfies TranslationOf<typeof errors>;
