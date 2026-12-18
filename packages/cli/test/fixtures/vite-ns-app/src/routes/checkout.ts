import { i18n } from "../i18n";
import checkout from "../locales/en/checkout";
import { join } from "../util";

/** The checkout page's words, in the active locale. */
export async function render(): Promise<string> {
  await i18n.intl.loadNamespace(checkout);
  const t = i18n.intl.t.scope(checkout);
  return join(t("title"), i18n.intl.t.scope(checkout, "payment")("submit", { amount: 12 }));
}
