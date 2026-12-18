import { Link, useParams } from "@tanstack/react-router";
import { i18n, useTranslations } from "../i18n";
import common from "../i18n/locales/en/common";

export function Nav() {
  const t = useTranslations(common);
  const param = useParams({ strict: false }).locale;
  const locale = i18n.isLocale(param) ? param : i18n.defaultLocale;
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
