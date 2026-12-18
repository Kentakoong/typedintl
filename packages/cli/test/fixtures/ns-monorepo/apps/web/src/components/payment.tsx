import { useTranslations } from "../i18n";

export function Payment() {
  // A subtree of the checkout namespace.
  const t = useTranslations("checkout.payment");
  return <p>{t("card.number")}</p>;
}
