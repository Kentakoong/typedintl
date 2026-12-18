import { createServerFn } from "@tanstack/react-start";
import { getRequestLocale } from "@typedintl/core/server";
import { i18n } from "./i18n";
import checkout from "./i18n/locales/en/checkout";

/** The locale `localeMiddleware` detected for the current request. */
export const getDetectedLocale = createServerFn({ method: "GET" }).handler(
  () => getRequestLocale(i18n.locales) ?? i18n.defaultLocale,
);

/**
 * A server function that answers in words: it loads the `checkout` namespace in the locale the
 * page shows (`localeFunctionMiddleware` sends it) and translates on the server.
 */
export const getStockNote = createServerFn({ method: "GET" }).handler(async () => {
  const locale = getRequestLocale(i18n.locales) ?? i18n.defaultLocale;
  const t = await i18n.forLocale(locale).loadNamespace(checkout);
  return t("stock.left", { count: 2 });
});
