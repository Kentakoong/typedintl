import { Outlet, createFileRoute, notFound, useMatches } from "@tanstack/react-router";
import { useMemo } from "react";
import { LocaleSwitcher } from "../../components/locale-switcher";
import { Nav } from "../../components/nav";
import { IntlProvider, createAppIntl } from "../../i18n";
import { toLocale } from "../../i18n/catalogs";
import { loadMessages, mergeMessages } from "../../i18n/messages";

export const Route = createFileRoute("/$locale")({
  // `params.locale` is any string: narrow it, or 404.
  beforeLoad: ({ params }) => {
    const locale = toLocale(params.locale);
    if (locale === undefined) throw notFound();
    return { locale };
  },
  // The layout needs the shared namespace; child routes add their own.
  loader: async ({ context }) => ({ messages: await loadMessages(context.locale, ["common"]) }),
  component: LocaleLayout,
});

function LocaleLayout() {
  const { locale } = Route.useRouteContext();
  // Loader data of every active route (this layout and the page below it).
  const messages = mergeMessages(
    useMatches({ select: (matches) => matches.map((m) => m.loaderData) }),
  );
  // One instance per locale and set of loaded namespaces. `Object.keys(messages)` is the
  // identity of that set; the contents of a loaded namespace never change.
  const namespaces = Object.keys(messages).sort().join(",");
  const intl = useMemo(() => createAppIntl(locale, messages), [locale, namespaces]);

  return (
    <IntlProvider intl={intl} locale={locale}>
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
