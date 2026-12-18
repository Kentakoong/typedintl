import { AddressFields } from "@typedintl-examples/shared-ui/address-fields";
import { useState } from "react";
import { useTranslations } from "../i18n";
import checkout from "../i18n/locales/en/checkout";

/**
 * Loaded with `React.lazy`. Its words come with it: the plugin sees that this module imports the
 * `checkout` namespace and starts loading it beside the `import()` of this chunk. The same holds
 * for the nested `forms.address` namespace of `AddressFields`, from the shared workspace package.
 */
export default function Checkout() {
  const t = useTranslations(checkout);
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
      <AddressFields />
      <button type="button">{t("payment.card.submit")}</button>
    </section>
  );
}
