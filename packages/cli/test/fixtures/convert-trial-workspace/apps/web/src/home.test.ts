// A language file of the kit by its path, as a test reads it.
import thaiForms from "@acme/kit/locales/forms/th";
import { defineI18n } from "@typedintl/core/syntax/icu";
import config from "../typedintl.config";
import { useTranslations } from "./i18n";

// A whole catalog written inline for the test: it stays as it is.
export const fixed = defineI18n({ config, messages: { en: { home: { title: "Home" } } } });

export function useTitle(): string {
  return useTranslations("home")("title");
}

export const thai = thaiForms;
