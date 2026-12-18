import type { LocaleShape } from "@typedintl/core";
import type en from "../en/signup";

export default {
  title: "Konto erstellen",
  submit: "Registrieren",
  success: "Willkommen an Bord, {email}!",
  email: "E-Mail",
  password: "Passwort",
  hint: 'Probiere taken@example.com für einen API-Validierungsfehler oder das Passwort "server-error".',
} satisfies LocaleShape<typeof en>;
