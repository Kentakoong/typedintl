import { Link } from "@tanstack/react-router";
import { i18n, useLocale, useTranslations } from "../i18n";
import common from "../i18n/locales/en/common";

const ONE_YEAR = 31_536_000;

/** Same page, other locale: `to="."` keeps the route and `params` swaps only `locale`. */
export function LocaleSwitcher() {
  const t = useTranslations(common);
  const [current] = useLocale();
  return (
    <nav aria-label={t("language.label")}>
      {i18n.locales.map((locale) => (
        <Link
          key={locale}
          to="."
          params={(previous) => ({ ...previous, locale })}
          hrefLang={locale}
          aria-current={locale === current ? "true" : undefined}
          onClick={() => {
            document.cookie = `locale=${locale}; path=/; max-age=${ONE_YEAR}; samesite=lax`;
          }}
        >
          {t(`language.${locale}`)}
        </Link>
      ))}
    </nav>
  );
}
