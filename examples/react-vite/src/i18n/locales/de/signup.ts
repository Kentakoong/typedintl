import type { TranslationOf } from "@typedintl/core";
import type signup from "#locales/signup";

export default {
  title: "Konto erstellen",
  submit: "Registrieren",
  success: "Willkommen an Bord, {email}!",
  email: "E-Mail",
  password: "Passwort",
  retry: "Versuche es in einer Minute erneut.",
  hint: 'Probiere taken@example.com für einen API-Validierungsfehler oder das Passwort "server-error".',
} satisfies TranslationOf<typeof signup>;
