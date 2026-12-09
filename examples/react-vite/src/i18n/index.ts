import { apiErrors } from "@typedintl-examples/api-contract";
import { bindErrors } from "@typedintl/core/errors";
import { defineI18n, glob, type LocaleOf } from "@typedintl/core/providers/react";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import config from "../../typedintl.config";
import * as en from "./locales/en";

export const i18n = defineI18n({
  config,
  messages: en, // the default locale types every t() and the error codes
  load: glob(import.meta.glob(["./locales/*/*.ts", "!./locales/en/**"])), // the other locales: one chunk per namespace
  syntax: icuSyntax, // the Vite plugin swaps in the parser-free build and precompiles each catalog
  errors: bindErrors(apiErrors), // a missing or wrong error message is a compile error here
});
export const { IntlProvider, useTranslations, useLocale, useErrorClient, T } = i18n;
export type Locale = LocaleOf<typeof i18n>;
