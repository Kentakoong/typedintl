import { createFileRoute } from "@tanstack/react-router";
import { i18n, useTranslations } from "../../i18n";
import { seoHead } from "../../i18n/seo";

export const Route = createFileRoute("/$locale/checkout")({
  loader: async ({ context }) => {
    await context.namespaces.preload(context.locale, ["checkout"]);
  },
  head: ({ match }) => {
    const locale = match.context.locale;
    const { t } = i18n.forLocale(locale);
    const seo = seoHead(locale, "/checkout");
    return { meta: [{ title: t("checkout.title") }, ...seo.meta], links: seo.links };
  },
  component: Checkout,
});

function Checkout() {
  const t = useTranslations("checkout");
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
      <button type="button">{t("payment.card.submit")}</button>
    </section>
  );
}
