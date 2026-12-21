import { useTranslations } from "./i18n";

export function usePayment(days: number): readonly string[] {
  const t = useTranslations("pages.checkout.payment");
  const page = useTranslations("pages.checkout");
  return [
    t("card"),
    t("expired", { days: String(days) }),
    t("bank.name"),
    page("title"),
    page("payment.card"),
  ];
}
