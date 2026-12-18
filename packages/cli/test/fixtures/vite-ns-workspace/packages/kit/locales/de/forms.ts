import { type TranslationOf, defineMessages } from "@typedintl/core";
import type forms from "#locales/forms";

export default defineMessages({
  email: { label: "E-Mail-Adresse", required: "Gib deine E-Mail-Adresse ein" },
}) satisfies TranslationOf<typeof forms>;
