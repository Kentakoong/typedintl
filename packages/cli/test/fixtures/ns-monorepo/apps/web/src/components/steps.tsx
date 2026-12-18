import { useTranslations } from "../i18n";

export function Steps({ step }: { step: "cart" | "pay" }) {
  const t = useTranslations("checkout");
  return <h2>{t(`steps.${step}.title`)}</h2>;
}
