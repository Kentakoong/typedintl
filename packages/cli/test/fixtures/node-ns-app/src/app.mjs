/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-type-assertion -- Plain JavaScript that no tsconfig types: its imports resolve as the app runs. */
// The app under plain Node.js: with `--import @typedintl/cli/register` each import of a namespace
// module is a handle with a loader per locale; without it, the default locale's words.
import { defineI18n } from "@typedintl/core";
import { namespaces } from "@typedintl/core/namespace";
import greet from "#locales/greet";
import shop from "#locales/shop";

const HANDLE = Symbol.for("typedintl.namespace");
/**
 * The id and locales of what an import of a namespace module became.
 *
 * @param {object} value - The import.
 * @returns {{ id: unknown, locales: string[] }} Its id, and the locales it has a loader for.
 */
const info = (value) => {
  /** @type {{ id?: unknown, loaders?: object }} */
  const state = Reflect.get(value, HANDLE) ?? {};
  return { id: state.id, locales: Object.keys(state.loaders ?? {}).toSorted() };
};

const i18n = defineI18n({ locales: ["en", "de", "th"], load: namespaces() });
/**
 * Every namespace's words in `locale`, a nested scope of `shop` included.
 *
 * @param {"en" | "de" | "th"} locale - The locale.
 * @returns {Promise<string>} The words.
 */
async function words(locale) {
  await i18n.intl.setLocale(locale);
  await Promise.all([i18n.intl.loadNamespace(greet), i18n.intl.loadNamespace(shop)]);
  const { t } = i18n.intl;
  return [
    t.scope(greet)("hello", { name: "Ada" }),
    t.scope(shop, "cart")("title"),
    t.scope(shop, "cart.empty")("label"),
  ].join(" | ");
}

// One instance switching locale, as a server rendering request after request does.
/** @type {Record<string, string>} */
const rendered = {};
for (const locale of /** @type {("en" | "de" | "th")[]} */ (process.argv.slice(2))) {
  // oxlint-disable-next-line no-await-in-loop -- One locale after the other, on one instance.
  rendered[locale] = await words(locale);
}
console.log(JSON.stringify({ namespaces: { greet: info(greet), shop: info(shop) }, rendered }));
