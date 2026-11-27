import { useState } from "react";
import { i18n, useTranslations } from "../i18n";

/**
 * Loaded with `React.lazy` (code) and a lazy namespace (messages). `i18n.intl.loadNamespace` returns
 * the same promise for the same locale and namespace, so it is safe to call during render.
 * Passing it to `useTranslations` suspends until the namespace is merged into the catalog.
 */
export default function Checkout() {
  const t = useTranslations("checkout", i18n.intl.loadNamespace("checkout"));
  const [card, setCard] = useState("");
  return (
    <section>
      <h1>{t("title")}</h1>
      <p>{t("summary.items", { count: 3 })}</p>
      <p>{t("summary.total", { amount: 59.9 })}</p>
      <h2>{t("payment.title")}</h2>
      <label>
        {t("payment.card.label")}
        <input value={card} onChange={(event) => setCard(event.target.value)} />
      </label>
      <p role="alert">
        {card.trim().length === 0
          ? t("payment.card.errors.required")
          : t("payment.card.errors.expired", { days: 3 })}
      </p>
      <button type="button">{t("payment.card.submit")}</button>
    </section>
  );
}
