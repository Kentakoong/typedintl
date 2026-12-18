import { defineI18n } from "@typedintl/core";
import config from "../typedintl.config";
import { cart, home } from "./locales/en";

const i18n = defineI18n({
  config,
  messages: { home, cart },
  load: { de: () => import("./locales/de") },
});

/** Both namespaces in `locale`, through string scopes. */
async function render(locale: "en" | "de"): Promise<string> {
  await i18n.intl.setLocale(locale);
  const t = i18n.intl.t;
  return `${t.scope("home")("title", { name: "Ada" })} | ${t("cart.empty")}`;
}

declare global {
  /** The renderer, for the test that runs the built app. */
  var renderWhole: typeof render | undefined;
}
globalThis.renderWhole = render;
