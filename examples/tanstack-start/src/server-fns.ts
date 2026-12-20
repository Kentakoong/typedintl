import { createServerFn } from "@tanstack/react-start";
import { getRequestLocale } from "@typedintl/core/server";
import checkout from "#locales/checkout";
import { i18n } from "./i18n";
import { stockCode } from "./server-secret";

/**
 * A server function that answers in words: it loads the `checkout` namespace in the locale the
 * page shows (`localeFunctionMiddleware` sends it) and translates on the server.
 */
export const getStockNote = createServerFn({ method: "GET" }).handler(async () => {
  const locale = getRequestLocale(i18n.locales) ?? i18n.defaultLocale;
  const t = await i18n.forLocale(locale).loadNamespace(checkout);
  // The server-only warehouse code gates the answer: the browser never loads it.
  return stockCode === "" ? "" : t("stock.left", { count: 2 });
});
