"use client";

import { Link, routes, useLocale, useLocalizedPathname, useTranslations } from "../i18n";
import common from "../i18n/locales/en/common";

/**
 * `usePathname()` returns the pathname without the locale prefix, and `Link` localizes it again
 * for the target locale (so `/de/kasse` becomes `/en/checkout`).
 */
export function LocaleSwitcher() {
  const t = useTranslations(common);
  const [current] = useLocale();
  const pathname = useLocalizedPathname();
  return (
    <nav aria-label={t("language.label")}>
      {routes.locales.map((locale) => (
        <Link
          key={locale}
          href={pathname}
          locale={locale}
          hrefLang={locale}
          aria-current={locale === current ? "true" : undefined}
        >
          {t(`language.${locale}`)}
        </Link>
      ))}
    </nav>
  );
}
