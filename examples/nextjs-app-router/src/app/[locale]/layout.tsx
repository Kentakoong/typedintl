import { getLocaleInfo } from "@typedintl/core/seo";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { LocaleSwitcher } from "../../components/locale-switcher";
import { Link, getMessages, getTranslations, routes, setRequestLocale } from "../../i18n";
import common from "../../i18n/locales/en/common";
import { Providers } from "./providers";

// Pre-render every locale at build time. Combined with `setRequestLocale` below, pages
// stay static: nothing reads headers or cookies.
export function generateStaticParams() {
  return routes.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale: raw } = await params;
  // `params.locale` is an arbitrary string: narrow it to a configured locale.
  const locale = routes.locales.find((candidate) => candidate === raw);
  if (locale === undefined) notFound();

  // Pin the locale for this request so every Server Component below can call
  // `getTranslations()` without a `params` prop.
  setRequestLocale(locale);
  const t = await getTranslations(common);
  const { lang, dir } = getLocaleInfo(locale);

  return (
    <html lang={lang} dir={dir}>
      <body>
        {/* The locale of the URL: Client Components load the namespaces they import in it. */}
        <Providers messages={await getMessages()}>
          <header>
            <strong>{t("appName")}</strong>
            <nav>
              <Link href="/">{t("nav.home")}</Link>
              <Link href="/checkout">{t("nav.checkout")}</Link>
              <Link href="/products/[id]" params={{ id: "42" }}>
                {t("nav.product")}
              </Link>
            </nav>
            <LocaleSwitcher />
          </header>
          <main>{children}</main>
        </Providers>
      </body>
    </html>
  );
}
