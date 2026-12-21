import { useTranslations } from "@typedintl/core/providers/react";
import { createElement, type ReactNode, useEffect } from "react";
import cart from "#locales/cart";

/** The cart page: its namespace, and a nested scope of it. */
export default function CartPage({
  onReady,
}: {
  readonly onReady?: (() => void) | undefined;
}): ReactNode {
  const t = useTranslations(cart);
  const total = useTranslations(cart, "summary.total");
  useEffect(() => onReady?.(), [onReady]);
  return createElement(
    "section",
    null,
    createElement("h2", null, t("title")),
    createElement("p", null, total("label", { amount: "12" })),
  );
}
