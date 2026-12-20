import { createFileRoute } from "@tanstack/react-router";
import account from "#locales/account";
import checkout from "#locales/checkout";
import { i18n, type Locale } from "../i18n";
import { deliveryNote } from "../words";

// The loader and the head read outside components, and preload nothing: the plugin does.
export const Route = createFileRoute("/$locale/checkout")({
  loader: ({ params }: { params: { locale: Locale } }) => ({ note: deliveryNote(params.locale) }),
  head: ({ match }: { match: { context: { locale: Locale } } }) =>
    i18n.forLocale(match.context.locale).t.scope(checkout)("title"),
  // Its component's words are not the route's to load: `useTranslations` waits for them.
  component: () => i18n.intl.t.scope(account)("title"),
});
