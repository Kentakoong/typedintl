import { getSeoMetadata } from "@typedintl/core/seo";
import type { Metadata } from "next";
import { SITE_ORIGIN, getTranslations, routes, setRequestLocale } from "../../../../i18n";
import product from "../../../../i18n/locales/en/product";

type Props = { params: Promise<{ locale: string; id: string }> };

const toLocale = (raw: string) =>
  routes.locales.find((candidate) => candidate === raw) ?? routes.defaultLocale;

// Dynamic route + `generateStaticParams`: Next merges this with the layout's locale params.
export function generateStaticParams() {
  return ["42", "43"].map((id) => ({ id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  setRequestLocale(locale);
  const t = await getTranslations(product);
  const seo = getSeoMetadata({
    origin: SITE_ORIGIN,
    locale,
    pathname: "/products/[id]",
    params: { id }, // required by the route key, checked by TypeScript
    routes,
  });
  return {
    title: t("title", { id }),
    alternates: { canonical: seo.canonical, languages: seo.languages },
  };
}

export default async function ProductPage({ params }: Props) {
  const { locale, id } = await params;
  setRequestLocale(toLocale(locale));
  const t = await getTranslations(product);
  return (
    <>
      <h1>{t("title", { id })}</h1>
      <p>{t("description")}</p>
    </>
  );
}
