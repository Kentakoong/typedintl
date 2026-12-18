import { defineMessages } from "@typedintl/core";

// The default locale is the source of truth: `defineMessages` types keys and ICU parameters from
// the words, and its import is the namespace (`getTranslations(common)`). Other locales are
// checked against its shape.
export default defineMessages({
  appName: "Typed Shop",
  nav: { home: "Home", checkout: "Go to checkout", product: "Featured product" },
  language: { label: "Language", en: "English", de: "Deutsch" },
});
