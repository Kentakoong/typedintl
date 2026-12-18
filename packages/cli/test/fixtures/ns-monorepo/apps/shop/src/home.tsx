import { i18n, useTranslations } from "./i18n";

export function Home() {
  const t = useTranslations("home");
  const tCart = useTranslations("cart", i18n.intl.loadNamespace("cart"));
  return (
    <main>
      <h1>{t("title")}</h1>
      <p>{tCart("items", { count: 2 })}</p>
    </main>
  );
}
