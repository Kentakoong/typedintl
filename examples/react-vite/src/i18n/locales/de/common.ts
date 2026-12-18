import type { LocaleShape } from "@typedintl/core";
import type en from "../en/common";

export default {
  appName: "Typed Shop",
  loading: "Lädt…",
  nav: { home: "Startseite", checkout: "Zur Kasse", signUp: "Beitreten" },
  language: { label: "Sprache", en: "English", de: "Deutsch", "de-CH": "Deutsch (Schweiz)" },
} satisfies LocaleShape<typeof en>;
