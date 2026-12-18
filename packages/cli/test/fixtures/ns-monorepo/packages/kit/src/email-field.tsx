import { useTranslations } from "@typedintl/core/providers/react";

// The app mounts this package's catalogs under `kit`: the names here are the app's.
export function EmailField() {
  const t = useTranslations("kit.forms.email");
  return <label>{t("label")}</label>;
}
