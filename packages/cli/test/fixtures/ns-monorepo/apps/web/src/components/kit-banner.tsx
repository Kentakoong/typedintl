import { useTranslations } from "../i18n";

export function KitBanner() {
  const t = useTranslations("kit.forms");
  return <small>{t("required")}</small>;
}
