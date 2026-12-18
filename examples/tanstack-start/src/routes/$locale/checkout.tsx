import { createFileRoute } from "@tanstack/react-router";
import { AddressFields } from "@typedintl-examples/shared-ui/address-fields";
import { useState } from "react";
import { i18n, useTranslations } from "../../i18n";
import checkout from "../../i18n/locales/en/checkout";
import { seoHead } from "../../i18n/seo";
import { getStockNote } from "../../server-fns";

export const Route = createFileRoute("/$locale/checkout")({
  // The page title needs the words before the component renders: load them (and record them for
  // the page). `undefined`, not a promise, once they have loaded.
  loader: ({ context }) => context.namespaces.preload(context.locale, [checkout]),
  head: ({ match }) => {
    const locale = match.context.locale;
    const t = i18n.forLocale(locale).t.scope(checkout);
    const seo = seoHead(locale, "/checkout");
    return { meta: [{ title: t("title") }, ...seo.meta], links: seo.links };
  },
  component: Checkout,
});

function Checkout() {
  const t = useTranslations(checkout);
  const [stock, setStock] = useState<string | null>(null);
  return (
    <section>
      <h1>{t("title")}</h1>
      <p>{t("summary.items", { count: 3 })}</p>
      <p>{t("summary.total", { amount: 59.9 })}</p>
      <h2>{t("payment.title")}</h2>
      <label>
        {t("payment.card.label")}
        <input />
      </label>
      <p role="alert">{t("payment.card.errors.expired", { days: 3 })}</p>
      <p>{t("payment.card.errors.required")}</p>
      {/* The shared package's nested namespace, rendered on the server and hydrated. */}
      <AddressFields />
      <button type="button">{t("payment.card.submit")}</button>
      {/* Words from a server function, in the page's locale. */}
      <button type="button" onClick={() => void getStockNote().then(setStock)}>
        {t("stock.check")}
      </button>
      {stock === null ? null : <p role="status">{stock}</p>}
    </section>
  );
}
