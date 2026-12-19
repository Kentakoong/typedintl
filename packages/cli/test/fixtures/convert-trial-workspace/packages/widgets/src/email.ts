import { useTranslations } from "@typedintl/core/providers/react";

// A package without a config of its own: the kit's and the app's includes both reach it.
export function useEmailLabel(): string {
  const t = useTranslations("forms");
  return t("email");
}
