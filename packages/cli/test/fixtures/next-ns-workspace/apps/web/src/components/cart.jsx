"use client";
/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime */

import { IntlProvider, useTranslations } from "@typedintl/core/providers/react";
import cart from "#locales/cart";
import { describeNamespace, i18n } from "../i18n.js";

function Words() {
  const t = useTranslations(cart);
  return (
    <>
      <p id="cart">{t("empty")}</p>
      <p id="cart-handle">{describeNamespace(cart)}</p>
    </>
  );
}

/**
 * A Client Component: its namespace loads in the browser too, in the locale of the page.
 *
 * @param {{ locale: "en" | "de" }} props - The page's locale.
 * @returns {import("react").ReactElement} The cart.
 */
export function Cart({ locale }) {
  return (
    <IntlProvider intl={i18n.intl} locale={locale}>
      <Words />
    </IntlProvider>
  );
}
