// The hook under another name.
import { useTranslations as useWords } from "./i18n";

export function useHome(): string[] {
  const t = useWords("home");
  const forms = useWords("kit.forms");
  return [t("title"), forms("required")];
}
