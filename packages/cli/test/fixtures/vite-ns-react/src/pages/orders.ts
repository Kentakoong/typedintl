import { useTranslations } from "@typedintl/core/providers/react";
import { createElement, lazy, type ReactNode, Suspense } from "react";
import account from "#locales/account";

/** A second layer of lazy chunks: the cart page is a chunk of this one's. */
const Cart = lazy(() => import("./cart"));

/** The orders page: the account's words, then the cart page behind its own boundary. */
export default function OrdersPage(): ReactNode {
  const t = useTranslations(account);
  return createElement(
    "section",
    null,
    createElement("h2", null, t("title")),
    createElement(Suspense, { fallback: null }, createElement(Cart)),
  );
}
