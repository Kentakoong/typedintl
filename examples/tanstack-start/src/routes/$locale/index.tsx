import { createFileRoute } from "@tanstack/react-router";
import { OrderSummary } from "@typedintl-examples/shared-ui/order-summary";
import { useState } from "react";
import { i18n, useTranslations } from "../../i18n";
import home from "../../i18n/locales/en/home";
import { seoHead } from "../../i18n/seo";

export const Route = createFileRoute("/$locale/")({
  // `head` reads the page's words: load them first (`head` runs after the loader).
  loader: ({ context }) => context.namespaces.preload(context.locale, [home]),
  // `head` runs on the server and the client: `forLocale` is the instance fixed to that locale.
  head: ({ match }) => {
    const locale = match.context.locale;
    const t = i18n.forLocale(locale).t.scope(home);
    return {
      meta: [{ title: t("title", { name: "Ada" }) }, ...seoHead(locale, "/").meta],
      links: seoHead(locale, "/").links,
    };
  },
  component: Home,
});

function Home() {
  const t = useTranslations(home);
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
      {/* A workspace package's namespace: recorded, hinted and hydrated like the app's. */}
      <OrderSummary items={count} />
    </section>
  );
}
