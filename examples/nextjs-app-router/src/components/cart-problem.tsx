"use client";

import { Suspense } from "react";
import { useErrorClient } from "../i18n";

/** The error client of a registry that loads on first use, read with `suspense: true`. */
function Message({ max }: { max: number }) {
  // Waits for the registry module under the nearest Suspense boundary (React 19).
  const client = useErrorClient({ suspense: true });
  const shown = client.present(client.from({ code: "cart.limit", status: 409, params: { max } }));
  return (
    <section data-testid="cart-problem">
      <h2>{shown.title}</h2>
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

/**
 * The same without `suspense`: the server and the hydrating browser render the generic copy
 * (they always match), and the real message follows right after hydration.
 */
export function CartProblemLive({ max }: { max: number }) {
  const client = useErrorClient();
  const shown = client.present(client.from({ code: "cart.limit", status: 409, params: { max } }));
  return (
    <section data-testid="cart-problem-live">
      <h2>{shown.title}</h2>
      <p>{shown.message}</p>
    </section>
  );
}
