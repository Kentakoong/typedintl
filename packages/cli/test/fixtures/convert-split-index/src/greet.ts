import { useTranslations } from "./i18n";

export function useGreeting(): string {
  return useTranslations("common")("hello");
}
