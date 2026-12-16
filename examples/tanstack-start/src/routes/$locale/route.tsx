import { Outlet, createFileRoute, notFound } from "@tanstack/react-router";
import { LocaleSwitcher } from "../../components/locale-switcher";
import { Nav } from "../../components/nav";
import { IntlProvider, i18n } from "../../i18n";

export const Route = createFileRoute("/$locale")({
  // `params.locale` is any string: narrow it, or 404.
  beforeLoad: ({ params }) => {
    if (!i18n.isLocale(params.locale)) throw notFound();
    return { locale: params.locale };
  },
  // The header's namespace, for every page under `/$locale` (`undefined`, not a promise, once it
  // has loaded: nothing to wait for).
  loader: ({ context }) => context.namespaces.preload(context.locale, ["common"]),
  component: LocaleLayout,
});

function LocaleLayout() {
  const { locale, namespaces } = Route.useRouteContext();
  // `namespaces`: each `useTranslations(ns)` below records its namespace on this request's set.
  return (
    <IntlProvider locale={locale} namespaces={namespaces}>
      <header>
        <Nav />
        <LocaleSwitcher />
      </header>
      <main>
        <Outlet />
      </main>
    </IntlProvider>
  );
}
