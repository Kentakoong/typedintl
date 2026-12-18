import { defineMessages, type TranslationOf } from "@typedintl/core";
import type common from "#locales/common";

export default defineMessages({
  appName: "Typed Shop",
  nav: { home: "Startseite", checkout: "Zur Kasse" },
  language: { label: "Sprache", en: "English", de: "Deutsch" },
}) satisfies TranslationOf<typeof common>;
