import { Outlet, createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import { namespacePreloadLinks } from "@typedintl/core/namespace/chunks";
import { routeChunks } from "@typedintl/core/providers/tanstack-start";
import { Footer } from "../../components/footer";
import { LocaleSwitcher } from "../../components/locale-switcher";
import { Nav } from "../../components/nav";
import { IntlProvider, i18n } from "../../i18n";

export const Route = createFileRoute("/$locale")({
  // `params.locale` is any string: narrow it, or 404.
  beforeLoad: ({ params }) => {
    if (!i18n.isLocale(params.locale)) throw notFound();
    return { locale: params.locale };
  },
  component: LocaleLayout,
});

function LocaleLayout() {
  const { locale, namespaces } = Route.useRouteContext();
  // Each `useTranslations(ns)` below records its namespace on this request's set.
  return (
    <IntlProvider locale={locale} namespaceSet={namespaces}>
      <header>
        <Nav />
        <LocaleSwitcher />
      </header>
      <main>
        <Outlet />
      </main>
      <Footer />
      {/* After the page: what it rendered with is recorded by now. React 19 hoists each link into
          the <head> it streams. In the browser the chunk map is a stub: nothing renders. */}
      <NamespaceLinks />
    </IntlProvider>
  );
}

/**
 * Renders after the page (siblings render in order), so the set holds what the page read; the
 * matched routes' chunks add the words of components still waiting for theirs (a first request).
 */
function NamespaceLinks() {
  const { locale, namespaces } = Route.useRouteContext();
  const code = routeChunks(useRouter());
  return namespacePreloadLinks(namespaces, { code, locale }).map((link) => (
    <link key={link.href} {...link} />
  ));
}
