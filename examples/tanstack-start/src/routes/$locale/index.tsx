import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { i18n, useTranslations } from "../../i18n";
import { seoHead } from "../../i18n/seo";

export const Route = createFileRoute("/$locale/")({
  // The namespaces this page renders; `head` runs after the loader, so `forLocale` has them.
  loader: async ({ context }) => {
    await context.namespaces.preload(context.locale, ["home"]);
  },
  // `head` runs on the server and the client: `forLocale` is the instance fixed to that locale.
  head: ({ match }) => {
    const locale = match.context.locale;
    const { t } = i18n.forLocale(locale);
    return {
      meta: [{ title: t("home.title", { name: "Ada" }) }, ...seoHead(locale, "/").meta],
      links: seoHead(locale, "/").links,
    };
  },
  component: Home,
});

function Home() {
  const t = useTranslations("home");
  const [count, setCount] = useState(1);
  return (
    <section>
      <h1>{t("title", { name: "Ada" })}</h1>
      <p>{t("subtitle")}</p>
      <p>
        {t("terms", {
          link: (children) => (
            <a href="https://example.com/terms" rel="noreferrer">
              {children}
            </a>
          ),
        })}
      </p>
      <p>{t("inbox", { count })}</p>
      <button type="button" onClick={() => setCount((value) => value + 1)}>
        {t("actions.add")}
      </button>
      <button type="button" onClick={() => setCount(0)}>
        {t("actions.clear")}
      </button>
    </section>
  );
}
