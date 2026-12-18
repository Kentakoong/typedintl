import { defineMessages, type TranslationOf } from "@typedintl/core";
import type common from "#locales/common";

export default defineMessages({
  appName: "Typed Shop",
  loading: "Lädt…",
  nav: { home: "Startseite", checkout: "Zur Kasse", signUp: "Beitreten" },
  language: { label: "Sprache", en: "English", de: "Deutsch", "de-CH": "Deutsch (Schweiz)" },
}) satisfies TranslationOf<typeof common>;
