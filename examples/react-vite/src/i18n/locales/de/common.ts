import type { LocaleShape } from "@typedintl/core";
import type { common as enCommon } from "../en/common";

export const common: LocaleShape<typeof enCommon> = {
  appName: "Typed Shop",
  loading: "Lädt…",
  nav: { home: "Startseite", checkout: "Zur Kasse", signUp: "Beitreten" },
  language: { label: "Sprache", en: "English", de: "Deutsch" },
};
