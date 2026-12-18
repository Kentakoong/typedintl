import order from "@typedintl-examples/shared-ui/locales/order";
import { OrderSummary } from "@typedintl-examples/shared-ui/order-summary";
import { useState } from "react";
import { useTranslations } from "../i18n";
import home from "../i18n/locales/en/home";

export function Home() {
  const t = useTranslations(home);
  // A namespace of a workspace package, imported through its `exports` (`./locales/*`).
  const tOrder = useTranslations(order);
  const [count, setCount] = useState(1);
  return (
    <section>
      <h1>{t("title", { name: "Ada" })}</h1>
      <p>{t("subtitle")}</p>
      <p data-testid="last-order">{tOrder("status", { status: "delivered" })}</p>
      {/* Rich text: each ICU tag gets a renderer and the result is a ReactNode. */}
      <p>
        {t("terms", {
          link: (children) => (
            <a href="https://example.com/terms" rel="noreferrer">
              {children}
            </a>
          ),
        })}
      </p>
      <p>{t("inbox", { count })}</p>
      <button type="button" onClick={() => setCount((value) => value + 1)}>
        {t("actions.add")}
      </button>
      <button type="button" onClick={() => setCount(0)}>
        {t("actions.clear")}
      </button>
      {/* From a workspace package with namespaces of its own: its words load with the app's. */}
      <OrderSummary items={count} />
    </section>
  );
}
