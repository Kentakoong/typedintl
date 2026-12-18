import { useTranslations } from "../i18n";

export function useLabel(): string {
  const t = useTranslations("kit.forms");
  return t("required");
}
