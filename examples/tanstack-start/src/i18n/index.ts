import { defineI18n, glob, type LocaleOf } from "@typedintl/core/providers/react";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import config from "../../typedintl.config";
import * as en from "./locales/en";

// One instance for the server and the browser. `<IntlProvider locale>` renders a request in its
// own locale without touching the shared instance, so concurrent requests never mix languages.
export const i18n = defineI18n({
  config,
  messages: en,
  syntax: icuSyntax,
  // Small catalogs: bundle every locale (`eager`), so the server render and hydration need no
  // async loading. For large ones, drop `eager` and preload the locale in a route loader.
  load: glob(import.meta.glob(["./locales/*/*.ts", "!./locales/en/**"], { eager: true })),
});
export const { IntlProvider, useTranslations, useLocale } = i18n;
export type Locale = LocaleOf<typeof i18n>;
