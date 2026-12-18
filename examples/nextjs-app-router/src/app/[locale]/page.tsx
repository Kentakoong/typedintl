import { getSeoMetadata } from "@typedintl/core/seo";
import type { Metadata } from "next";
import { Inbox } from "../../components/inbox";
import { SITE_ORIGIN, getLocale, getTranslations, routes, setRequestLocale } from "../../i18n";
import home from "../../i18n/locales/en/home";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = routes.locales.find((candidate) => candidate === raw) ?? routes.defaultLocale;
  setRequestLocale(locale);
  const t = await getTranslations(home);
  const seo = getSeoMetadata({ origin: SITE_ORIGIN, locale, pathname: "/", routes });
  return {
    title: t("title", { name: "Ada" }),
    description: t("subtitle"),
    // canonical + hreflang (`alternates.languages`, including `x-default`).
    alternates: { canonical: seo.canonical, languages: seo.languages },
    openGraph: { locale: seo.openGraph.locale, alternateLocale: seo.openGraph.alternateLocale },
  };
}

export default async function HomePage({ params }: Props) {
  const { locale: raw } = await params;
  setRequestLocale(routes.locales.find((candidate) => candidate === raw) ?? routes.defaultLocale);
  const t = await getTranslations(home);
  const locale = await getLocale();
  return (
    <>
      <h1>{t("title", { name: "Ada" })}</h1>
      <p>{t("subtitle")}</p>
      {/* Rich text: each ICU tag needs a renderer, and the result is a ReactNode. */}
      <p>
        {t("terms", {
          link: (children) => (
            <a href={`/${locale}`} rel="noreferrer">
              {children}
            </a>
          ),
        })}
      </p>
      <Inbox />
    </>
  );
}
