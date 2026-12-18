import { useTranslations } from "../i18n";

export function Nav() {
  const t = useTranslations("common");
  return <nav>{t("nav.home")}</nav>;
}
