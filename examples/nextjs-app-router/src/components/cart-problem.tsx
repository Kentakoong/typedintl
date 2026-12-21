"use client";

import { Suspense, useSyncExternalStore } from "react";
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

const noop = () => () => undefined;

/**
 * The same without `suspense`: the generic copy first, the real message once the registry loads.
 * The server has no registry yet, so it renders only in the browser (a server render of the
 * generic copy would not match a hydration that finds the registry already loaded).
 */
export function CartProblemLive({ max }: { max: number }) {
  const mounted = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  return mounted ? <Live max={max} /> : null;
}

function Live({ max }: { max: number }) {
  const client = useErrorClient();
  const shown = client.present(client.from({ code: "cart.limit", status: 409, params: { max } }));
  return (
    <section data-testid="cart-problem-live">
      <h2>{shown.title}</h2>
      <p>{shown.message}</p>
    </section>
  );
}
