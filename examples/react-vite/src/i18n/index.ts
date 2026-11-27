import { apiErrors } from "@typedintl-examples/api-contract";
import { bindErrors } from "typedintl/errors";
import { defineI18n, glob, type LocaleOf } from "typedintl/providers/react";
import { createICURuntimeSyntax } from "typedintl/syntax/icu/runtime";
import config from "../../typedintl.config";
import { compiled } from "./icu.compiled";
import * as en from "./locales/en";

export const i18n = defineI18n({
  config,
  messages: en, // the default locale types every t() and the error codes
  load: glob(import.meta.glob(["./locales/*/*.ts", "!./locales/en/**"])), // the other locales: one chunk per namespace
  syntax: createICURuntimeSyntax({ compiled }), // `typedintl compile` output: no ICU parser in the bundle
  errors: bindErrors(apiErrors), // a missing or wrong error message is a compile error here
});
export const { IntlProvider, useTranslations, useLocale, useErrorClient, T } = i18n;
export type Locale = LocaleOf<typeof i18n>;
