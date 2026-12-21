import { getSeoMetadata } from "@typedintl/core/seo";
import type { Metadata } from "next";
import checkout from "#locales/checkout";
import { CartProblem, CartProblemLive } from "../../../components/cart-problem";
import { CheckoutForm } from "../../../components/checkout-form";
import { SITE_ORIGIN, getTranslations, routes, setRequestLocale } from "../../../i18n";

type Props = { params: Promise<{ locale: string }> };

const toLocale = (raw: string) =>
  routes.locales.find((candidate) => candidate === raw) ?? routes.defaultLocale;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = toLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations(checkout);
  // `pathname` takes any path (a route key here); it is not checked against the route table, so
  // keep it in step with `pathnames` in `i18n/index.ts`.
  const seo = getSeoMetadata({ origin: SITE_ORIGIN, locale, pathname: "/checkout", routes });
  return {
    title: t("title"),
    alternates: { canonical: seo.canonical, languages: seo.languages },
  };
}

export default async function CheckoutPage({ params }: Props) {
  setRequestLocale(toLocale((await params).locale));
  const t = await getTranslations(checkout);
  // A subtree of the namespace: keys below `summary`.
  const tSummary = await getTranslations(checkout, "summary");
  return (
    <>
      <h1>{t("title")}</h1>
      <p>{tSummary("items", { count: 3 })}</p>
      <p>{tSummary("total", { amount: 59.9 })}</p>
      <CheckoutForm />
      <CartProblem max={5} />
      <CartProblemLive max={7} />
    </>
  );
}
