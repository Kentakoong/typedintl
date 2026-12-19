"use client";
/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime */

import { bundledWords } from "@typedintl/core/namespace";
import { IntlProvider, useTranslations } from "@typedintl/core/providers/react";
import cart from "#locales/cart";
import fatal from "#locales/fatal";
import { describeNamespace, i18n } from "../i18n.js";

/** Every language's words of the bundled namespace, as the module evaluates. */
const copy = bundledWords(fatal);

function Words() {
  const t = useTranslations(cart);
  const broken = useTranslations(fatal);
  return (
    <>
      <p id="cart">{t("empty")}</p>
      <p id="bundled">{`${copy.de.title} | ${copy.en.title} | ${broken("retry", { name: "Ada" })}`}</p>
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
