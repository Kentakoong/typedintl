import { defineMessages, type TranslationOf } from "@typedintl/core";
import type emails from "#locales/emails";

export default defineMessages({
  welcome: {
    subject: "Willkommen bei Typed Shop, {name}",
    body: "Hallo {name},\n\ndein Konto ist bereit und wir haben ihm {credits, plural, one {# Guthaben} other {# Guthaben}} gutgeschrieben.",
    signature: "Das Typed-Shop-Team",
  },
}) satisfies TranslationOf<typeof emails>;
