import type { LocaleShape } from "@typedintl/core";
import type en from "../en/emails.ts";

export default {
  welcome: {
    subject: "Willkommen bei Typed Shop, {name}",
    body: "Hallo {name},\n\ndein Konto ist bereit und wir haben ihm {credits, plural, one {# Guthaben} other {# Guthaben}} gutgeschrieben.",
    signature: "Das Typed-Shop-Team",
  },
} satisfies LocaleShape<typeof en>;
