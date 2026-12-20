import { createNamespaceSet } from "@typedintl/core/namespace";
import { i18n } from "./i18n";
import { Route as checkout } from "./routes/checkout";
import * as orders from "./routes/orders";
import { Route as root } from "./routes/root";

/** The `beforeLoad` the plugin gave a route (it wrote none). */
const beforeLoadOf = (route: { options: object }): ((context: object) => unknown) | undefined => {
  const hook: unknown = Reflect.get(route.options, "beforeLoad");
  if (typeof hook !== "function") return undefined;
  return (context): unknown => {
    const result: unknown = Reflect.apply(hook, route.options, [context]);
    return result;
  };
};

/**
 * A page of each router, as the router runs it: TanStack's `beforeLoad` of each match from the
 * root down, then the loaders, then the heads; React Router's loader, then its `meta`.
 */
export async function render(locale: "en" | "de") {
  const namespaces = createNamespaceSet(i18n);
  const matches = [root, checkout].map((route) => ({ routeId: route.id }));
  const context = { namespaces, locale };
  const params = { locale };
  for (const route of [root, checkout]) {
    // oxlint-disable-next-line no-await-in-loop -- From the root down, one at a time, as TanStack does.
    await beforeLoadOf(route)?.({ params, context, matches });
  }
  // The loader and the heads wait for their own reads (the plugin wraps them): TanStack awaits each.
  const data = await Promise.resolve(checkout.options.loader({ params }));
  const match = { context };
  const heads = [root.options.head({ match }), checkout.options.head({ match })];
  const page = [...(await Promise.all(heads.map((head) => Promise.resolve(head)))), data.note];
  const lang = { lang: locale };
  // React Router runs `loader` on the server and `clientLoader` in the browser.
  const load = import.meta.env.SSR ? orders.loader : orders.clientLoader;
  const { count } = await load({ params: lang });
  page.push(orders.meta({ params: lang })[0]?.title ?? "", count);
  return { page: page.join(" | "), sent: namespaces.dehydrate() };
}

declare global {
  var renderRoutes: typeof render | undefined;
}
globalThis.renderRoutes = render;
