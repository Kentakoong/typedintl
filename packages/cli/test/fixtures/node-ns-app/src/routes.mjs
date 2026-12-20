/* oxlint-disable typescript/no-unsafe-call -- Plain JavaScript that no tsconfig types: its imports resolve as the app runs. */
// A plain Node.js server running a route's code outside components, with the runtime the bundler
// plugins hand route modules (`withReads`, `routeReads`): each reads its namespaces with no
// preload, in the request's locale (`runWithLocale`, as `localeMiddleware` sets it) or its route's.
import { defineI18n } from "@typedintl/core";
import { routeReads, withReads } from "@typedintl/core/internal";
import { createNamespaceSet, namespaces } from "@typedintl/core/namespace";
import { getRequestLocale, runWithLocale } from "@typedintl/core/server";
import greet from "#locales/greet";
import shop from "#locales/shop";

const i18n = defineI18n({ locales: ["en", "de", "th"], load: namespaces() });

// A loader that answers in the request's locale (a React Router loader, a server function).
const loader = withReads(
  () => i18n.forLocale(getRequestLocale() ?? "en").t.scope(greet)("hello", { name: "Ada" }),
  [greet],
);
/** @type {Record<string, unknown>} */
const out = {};
for (const locale of process.argv.slice(2)) {
  // oxlint-disable-next-line no-await-in-loop -- One request after the other.
  out[locale] = await runWithLocale(locale, () => loader({ params: {} }));
}

// A TanStack route whose head reads `shop`, run as the router runs it, with the request's set.
const route = routeReads(
  {
    id: "/$locale/cart",
    options: { head: () => i18n.forLocale("de").t.scope(shop, "cart")("title") },
  },
  { head: [shop] },
);
const set = createNamespaceSet(i18n);
const context = { params: { locale: "de" }, context: { namespaces: set } };
await route.options.beforeLoad(context);
out["head"] = await Promise.resolve(route.options.head(context));
out["sent"] = Object.keys(set.dehydrate());
console.log(JSON.stringify(out));
