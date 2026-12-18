"use client";

import { AddressFields } from "@typedintl-examples/shared-ui/address-fields";
import { useState } from "react";
import { useTranslations } from "../i18n";
import checkout from "../i18n/locales/en/checkout";

export function CheckoutForm() {
  const t = useTranslations(checkout);
  const [card, setCard] = useState("");
  const [expiredDays, setExpiredDays] = useState<number | null>(null);
  const missing = card.trim().length === 0;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        // Pretend the payment API said the card expired 3 days ago.
        setExpiredDays(missing ? null : 3);
      }}
    >
      <h2>{t("payment.title")}</h2>
      <label>
        {t("payment.card.label")}
        <input value={card} onChange={(event) => setCard(event.target.value)} />
      </label>
      {/* Deep key: checkout.payment.card.errors.* */}
      <p role="alert">
        {expiredDays === null ? "" : t("payment.card.errors.expired", { days: expiredDays })}
      </p>
      {/* The shared package's nested namespace (`forms.address`). */}
      <AddressFields />
      <button type="submit">{t("payment.card.submit")}</button>
      {missing ? <p>{t("payment.card.errors.required")}</p> : null}
    </form>
  );
}
