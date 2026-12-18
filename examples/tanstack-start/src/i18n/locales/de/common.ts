import type { LocaleShape } from "@typedintl/core";
import type en from "../en/common";

export default {
  appName: "Typed Shop",
  nav: { home: "Startseite", checkout: "Zur Kasse" },
  language: { label: "Sprache", en: "English", de: "Deutsch" },
} satisfies LocaleShape<typeof en>;
