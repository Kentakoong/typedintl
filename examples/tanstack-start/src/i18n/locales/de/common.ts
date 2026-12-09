import type { LocaleShape } from "@typedintl/core";
import type { common as enCommon } from "../en/common";

export const common: LocaleShape<typeof enCommon> = {
  appName: "Typed Shop",
  nav: { home: "Startseite", checkout: "Zur Kasse" },
  language: { label: "Sprache", en: "English", de: "Deutsch" },
};
