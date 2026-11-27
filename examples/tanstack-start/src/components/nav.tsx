import { Link, useParams } from "@tanstack/react-router";
import { useTranslations } from "../i18n";
import { defaultLocale, toLocale } from "../i18n/catalogs";

export function Nav() {
  const t = useTranslations("common");
  const locale = toLocale(useParams({ strict: false }).locale) ?? defaultLocale;
  return (
    <nav>
      <strong>{t("appName")}</strong>
      {/* Typed: `to` must be a real route and `params` must match its dynamic segments. */}
      <Link to="/$locale" params={{ locale }}>
        {t("nav.home")}
      </Link>
      <Link to="/$locale/checkout" params={{ locale }}>
        {t("nav.checkout")}
      </Link>
    </nav>
  );
}
