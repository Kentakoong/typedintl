import { createFileRoute } from "@tanstack/react-router";
import { AddressFields } from "@typedintl-examples/shared-ui/address-fields";
import { Suspense, useState } from "react";
import checkout from "#locales/checkout";
import { i18n, useErrorClient, useTranslations } from "../../i18n";
import { seoHead } from "../../i18n/seo";
import { getStockNote } from "../../server-fns";

export const Route = createFileRoute("/$locale/checkout")({
  // The loader and the head read the page's words outside React. Nothing loads them by hand: the
  // typedintl() plugin sees what this code reads, and the route loads it before the loader runs.
  loader: ({ context }) => ({
    delivery: i18n.forLocale(context.locale).t.scope(checkout)("delivery", { days: 2 }),
  }),
  head: ({ match }) => {
    const locale = match.context.locale;
    const t = i18n.forLocale(locale).t.scope(checkout);
    const seo = seoHead(locale, "/checkout");
    return { meta: [{ title: t("title") }, ...seo.meta], links: seo.links };
  },
  component: Checkout,
});

/** Only `useErrorClient`: it loads the registry and the `errors` messages by itself. */
function CartProblem() {
  const client = useErrorClient({ suspense: true });
  const shown = client.present(
    client.from({ code: "cart.limit", status: 409, params: { max: 5 } }),
  );
  return (
    <section data-testid="cart-problem">
      <h2>{shown.title}</h2>
      <p>{shown.message}</p>
    </section>
  );
}

/** The same without `suspense`: the generic copy in the server's HTML, the real one after hydration. */
function CartProblemLive() {
  const client = useErrorClient();
  const shown = client.present(
    client.from({ code: "cart.limit", status: 409, params: { max: 7 } }),
  );
  return (
    <section data-testid="cart-problem-live">
      <h2>{shown.title}</h2>
      <p>{shown.message}</p>
    </section>
  );
}

function Checkout() {
  const t = useTranslations(checkout);
  const { delivery } = Route.useLoaderData();
  const [stock, setStock] = useState<string | null>(null);
  return (
    <section>
      <h1>{t("title")}</h1>
      <p>{t("summary.items", { count: 3 })}</p>
      <p>{t("summary.total", { amount: 59.9 })}</p>
      <p>{delivery}</p>
      <h2>{t("payment.title")}</h2>
      <label>
        {t("payment.card.label")}
        <input />
      </label>
      <p role="alert">{t("payment.card.errors.expired", { days: 3 })}</p>
      <p>{t("payment.card.errors.required")}</p>
      {/* The shared package's nested namespace, rendered on the server and hydrated. */}
      <AddressFields />
      <button type="button">{t("payment.card.submit")}</button>
      {/* Words from a server function, in the page's locale. */}
      <button type="button" onClick={() => void getStockNote().then(setStock)}>
        {t("stock.check")}
      </button>
      {stock === null ? null : <p role="status">{stock}</p>}
      <Suspense fallback={<p data-testid="cart-problem">...</p>}>
        <CartProblem />
      </Suspense>
      <CartProblemLive />
    </section>
  );
}
