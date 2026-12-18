import type { LocaleShape } from "@typedintl/core";
import type en from "../en/common";

export default {
  appName: "Typed Shop",
  nav: { home: "Startseite", checkout: "Zur Kasse", product: "Produkt des Monats" },
  language: { label: "Sprache", en: "English", de: "Deutsch" },
} satisfies LocaleShape<typeof en>;
