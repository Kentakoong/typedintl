import { createRootRoute } from "@tanstack/react-router";
import common from "#locales/common";
import { i18n, type Locale } from "../i18n";

export const Route = createRootRoute({
  head: ({ match }: { match: { context: { locale: Locale } } }) =>
    i18n.forLocale(match.context.locale).t.scope(common)("site"),
});
