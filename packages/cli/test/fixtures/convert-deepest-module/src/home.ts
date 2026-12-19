import { useTranslations } from "./i18n";

// Every key it reads is in pages.home, a namespace below pages.
export function useHome(): string[] {
  const t = useTranslations("pages");
  return [t("home.title"), t("home.body")];
}
