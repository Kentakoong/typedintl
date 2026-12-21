import account from "#locales/account";
import cart from "#locales/cart";
import shell from "#locales/shell";
import type { I18n, Locale } from "./i18n";
import { type NamespaceInfo, namespaceInfo } from "./probe";

/** What each import of a namespace module became. */
export const namespaces = (): Record<string, NamespaceInfo | undefined> => ({
  account: namespaceInfo(account),
  cart: namespaceInfo(cart),
  shell: namespaceInfo(shell),
});

/**
 * Switches `i18n` to `locale` and renders a line of every namespace's words, a nested scope of
 * `cart` included. Thai has no `account` namespace: its line is the English one.
 */
export async function words(i18n: I18n, locale: Locale): Promise<string> {
  await i18n.intl.setLocale(locale);
  await Promise.all([
    i18n.intl.loadNamespace(shell),
    i18n.intl.loadNamespace(cart),
    i18n.intl.loadNamespace(account),
  ]);
  const { t } = i18n.intl;
  return [
    t.scope(shell)("hello", { name: "Ada" }),
    t.scope(cart)("title"),
    t.scope(cart, "summary.total")("label", { amount: "12" }),
    t.scope(account)("title"),
  ].join(" | ");
}
