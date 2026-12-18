import { useTranslations } from "@typedintl/core/providers/react";

export function useSaveLabel(): string {
  const t = useTranslations("button");
  return t("save");
}
