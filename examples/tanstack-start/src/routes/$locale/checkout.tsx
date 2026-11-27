import { createFileRoute } from "@tanstack/react-router";
import { createAppIntl, useTranslations } from "../../i18n";
import { loadMessages } from "../../i18n/messages";
import { seoHead } from "../../i18n/seo";

export const Route = createFileRoute("/$locale/checkout")({
  loader: async ({ context }) => ({ messages: await loadMessages(context.locale, ["checkout"]) }),
  head: ({ loaderData, match }) => {
    const locale = match.context.locale;
    const { t } = createAppIntl(locale, loaderData?.messages ?? {});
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
