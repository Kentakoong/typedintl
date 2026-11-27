import { createServerFn } from "@tanstack/react-start";
import { getRequestLocale } from "typedintl/server";
import { defaultLocale, locales } from "./i18n/catalogs";

/** The locale `localeMiddleware` detected for the current request. */
export const getDetectedLocale = createServerFn({ method: "GET" }).handler(
  () => getRequestLocale(locales) ?? defaultLocale,
);
