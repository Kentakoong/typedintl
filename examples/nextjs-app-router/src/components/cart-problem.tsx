"use client";

import { Suspense } from "react";
import errors from "#locales/errors";
import { useErrorClient, useTranslations } from "../i18n";

/** The error client of a registry that loads on first use, read with `suspense: true`. */
function Message({ max }: { max: number }) {
  // Using the namespace here ships its words to the browser with this component; the error
  // client reads its messages from the same namespace.
  const t = useTranslations(errors);
  // Waits for the registry module under the nearest Suspense boundary (React 19).
  const client = useErrorClient({ suspense: true });
  const shown = client.present(client.from({ code: "cart.limit", status: 409, params: { max } }));
  return (
    <section data-testid="cart-problem">
      <h2>{t("cart.limit.title")}</h2>
      <p>{shown.message}</p>
    </section>
  );
}

export function CartProblem({ max }: { max: number }) {
  return (
    <Suspense fallback={<p data-testid="cart-problem">...</p>}>
      <Message max={max} />
    </Suspense>
  );
}
