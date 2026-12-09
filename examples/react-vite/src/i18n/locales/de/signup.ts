import type { LocaleShape } from "@typedintl/core";
import type { signup as enSignup } from "../en/signup";

export const signup: LocaleShape<typeof enSignup> = {
  title: "Konto erstellen",
  submit: "Registrieren",
  success: "Willkommen an Bord, {email}!",
  email: "E-Mail",
  password: "Passwort",
  hint: 'Probiere taken@example.com für einen API-Validierungsfehler oder das Passwort "server-error".',
};
