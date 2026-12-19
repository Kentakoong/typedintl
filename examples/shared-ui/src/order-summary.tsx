"use client";

import type { WordsOf } from "@typedintl/core";
import { useTranslations } from "@typedintl/core/providers/react";
import { useState } from "react";
import order from "#locales/order";

const steps = ["pending", "shipped", "delivered"] as const;

/** An order card: ICU `select` (status), `plural` (items) and rich text (the help link). */
export function OrderSummary({ items }: { readonly items: number }) {
  // The app's `IntlProvider` supplies the locale; the package never creates an instance. Its
  // messages are ICU, which the hook cannot know without the app's `Register`: name it.
  const t = useTranslations<WordsOf<typeof order>, "icu">(order);
  const [step, setStep] = useState(0);
  const status = steps[step % steps.length] ?? "pending";
  return (
    <section aria-label={t("heading")}>
      <h2>{t("heading")}</h2>
      <p data-testid="order-status">{t("status", { status })}</p>
      <p data-testid="order-items">{t("items", { count: items })}</p>
      <button type="button" onClick={() => setStep((value) => value + 1)}>
        {t("next")}
      </button>
      <p>{t("help", { help: (children) => <a href="#help">{children}</a> })}</p>
    </section>
  );
}
