import { useTranslations } from "@typedintl/core/providers/react";

// "home" is a namespace below "pages", not a key of it.
export function useHomeWords(): unknown {
  const t = useTranslations("pages");
  return t("home");
}
