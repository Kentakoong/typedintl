import { defineLocalizedRoutes, getSeoMetadata } from "@typedintl/core/seo";
import { i18n, type Locale } from "./index";

export const SITE_ORIGIN = "http://localhost:3000";

/** The route table behind canonical URLs and hreflang. Keys are typed. */
export const routes = defineLocalizedRoutes({
  locales: i18n.locales,
  defaultLocale: i18n.defaultLocale,
  prefixMode: "always",
  pathnames: { "/": "/", "/checkout": "/checkout" },
});

/** `<head>` tags for one page: canonical, hreflang alternates (with x-default) and og:locale. */
export function seoHead(locale: Locale, pathname: "/" | "/checkout") {
  const seo = getSeoMetadata({ origin: SITE_ORIGIN, locale, pathname, routes });
  return {
    meta: [
      { property: "og:locale", content: seo.openGraph.locale },
      ...seo.openGraph.alternateLocale.map((content) => ({
        property: "og:locale:alternate",
        content,
      })),
    ],
    links: [
      { rel: "canonical", href: seo.canonical },
      ...seo.alternates.map((alternate) => ({
        rel: "alternate",
        hrefLang: alternate.hreflang,
        href: alternate.href,
      })),
    ],
  };
}
