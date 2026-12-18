import { i18n } from "./i18n";
import common from "./locales/en/common";

const routes = {
  checkout: () => import("./routes/checkout"),
  account: () => import("./routes/account"),
};

/** Render a page in `locale`: the entry's own words, then the lazy route's. */
export async function render(locale: "en" | "de", page: keyof typeof routes): Promise<string> {
  await i18n.intl.setLocale(locale);
  await i18n.intl.loadNamespace(common);
  const route = await routes[page]();
  return `${i18n.intl.t.scope(common)("hello", { name: "Ada" })} | ${await route.render()}`;
}

declare global {
  /** The page renderer, for the test that runs the built app. */
  var renderPage: typeof render | undefined;
}
// The app's side effect: an app build keeps no exports of its entry.
globalThis.renderPage = render;
