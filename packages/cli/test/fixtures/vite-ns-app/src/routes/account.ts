import { i18n } from "../i18n";
import account from "../locales/en/account";
import { join } from "../util";

/** The account page's words, in the active locale. */
export async function render(): Promise<string> {
  await i18n.intl.loadNamespace(account);
  const t = i18n.intl.t.scope(account);
  return join(t("title"), t("logout"));
}
