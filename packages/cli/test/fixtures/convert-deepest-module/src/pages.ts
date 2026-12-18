import { useTranslations } from "./i18n";

// The words of pages itself.
export function usePages(): string {
  const t = useTranslations("pages");
  return t("title");
}
