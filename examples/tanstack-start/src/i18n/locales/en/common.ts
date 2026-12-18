import { defineMessages } from "@typedintl/core";

// The default locale is the source of truth: keys and ICU parameters are inferred from it, and
// the import of this module is the namespace (`useTranslations(common)`). Other locales are
// plain objects checked against its shape.
export default defineMessages({
  appName: "Typed Shop",
  nav: { home: "Home", checkout: "Go to checkout" },
  language: { label: "Language", en: "English", de: "Deutsch" },
});
