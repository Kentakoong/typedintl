import { createReactI18n, glob } from "@typedintl/core/providers/react";
import { defineI18n } from "@typedintl/core/syntax/icu";
import config from "../typedintl.config";
import * as en from "./locales/en";

export const i18n = createReactI18n(
  defineI18n({
    config,
    messages: en, // the default locale types every t()
    load: glob(import.meta.glob(["./locales/*/*.ts", "!./locales/en/**"])),
  }),
);
export const { useTranslations } = i18n;
