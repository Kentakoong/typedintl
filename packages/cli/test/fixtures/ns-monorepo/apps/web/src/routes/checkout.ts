import { i18n } from "../i18n";
import type { RouterContext } from "../router";

export const route = {
  loader: ({ context }: { context: RouterContext }) =>
    context.namespaces.preload(context.locale, ["checkout", "checkout.payment", "common"]),
  head: ({ context }: { context: RouterContext }) => {
    const t = i18n.forLocale(context.locale).t.scope("checkout");
    return { title: t("title") };
  },
};

export async function loadSettings(): Promise<void> {
  await i18n.intl.loadNamespace("settings");
}
