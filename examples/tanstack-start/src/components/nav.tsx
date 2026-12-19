import { Link, useParams } from "@tanstack/react-router";
import common from "#locales/common";
import { i18n, useTranslations } from "../i18n";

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
