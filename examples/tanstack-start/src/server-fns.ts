import { createServerFn } from "@tanstack/react-start";
import { getRequestLocale } from "@typedintl/core/server";
import { i18n } from "./i18n";

/** The locale `localeMiddleware` detected for the current request. */
export const getDetectedLocale = createServerFn({ method: "GET" }).handler(
  () => getRequestLocale(i18n.locales) ?? i18n.defaultLocale,
);
