import { defineMessages } from "@typedintl/core";

// The default locale is the source of truth: `as const` keeps every message a string literal,
// so keys and ICU parameters are inferred from it. Other locales are checked against its shape.
export default defineMessages({
  appName: "Typed Shop",
  loading: "Loading…",
  nav: { home: "Home", checkout: "Go to checkout", signUp: "Join" },
  language: { label: "Language", en: "English", de: "Deutsch", "de-CH": "Deutsch (Schweiz)" },
});
