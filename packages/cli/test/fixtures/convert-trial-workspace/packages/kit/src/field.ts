import { useTranslations } from "@typedintl/core/providers/react";

export function useRequired(): string {
  const t = useTranslations("forms");
  return t("required");
}
