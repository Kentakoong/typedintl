import { usePageTranslations } from "../i18n";

export function Settings() {
  const t = usePageTranslations("settings.theme");
  return <button type="button">{t("dark")}</button>;
}
