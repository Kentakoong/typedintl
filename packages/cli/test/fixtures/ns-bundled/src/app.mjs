// One app for every mode a bundled namespace runs in: Vite (build, dev, SSR), Vitest and Node.js (node.mjs).
import { bundledWords, hydrateNamespaces, namespaces } from "@typedintl/core/namespace";
import { defineI18n } from "@typedintl/core/syntax/icu";
import fatal from "#locales/fatal";
import home from "#locales/home";

/** Every language's words as the module evaluates: no i18n instance exists yet. */
const copy = bundledWords(fatal);

const i18n = defineI18n({
  locales: ["en", "de", "th"],
  load: namespaces(),
  // Written before the instance it belongs to exists.
  missing: (event) => bundledWords(fatal)[event.locale].fallback,
});

/**
 * What the app shows of the bundled namespace in `locale`.
 *
 * @param {"en" | "de" | "th"} locale - The locale.
 * @returns {Promise<Record<string, string>>} The words, by how they were read.
 */
export async function show(locale) {
  const { t } = i18n.forLocale(locale);
  // Nothing loaded it: a translator reads it at once.
  const translated = t.scope(fatal)("retry", { name: "Ada" });
  const words = await i18n.forLocale(locale).loadNamespace(home);
  const route = await import("./route.mjs");
  return {
    copy: copy[locale].title,
    translated,
    missing: words("gone"),
    route: await route.show(i18n, locale),
  };
}

/**
 * As `show`, once the app switched to `locale` and asked for the namespace in it: a browser
 * build holds the main language's words of a bundled namespace, and loads another locale's as
 * it loads any namespace (a component that reads it waits for them; this app asks).
 *
 * @param {"en" | "de" | "th"} locale - The locale.
 * @returns {Promise<Record<string, string>>} The words, by how they were read.
 */
export async function showActive(locale) {
  await i18n.intl.setLocale(locale);
  await i18n.intl.loadNamespace(fatal);
  return show(locale);
}

/**
 * The bundled words of `locale` as they are now, with no switch and no load.
 *
 * @param {"en" | "de" | "th"} locale - The locale.
 * @returns {string} The title.
 */
export const titleNow = (locale) => copy[locale].title;

/**
 * What a page in `locale` shows of the bundled namespace once it hydrated with `state`, read
 * synchronously: nothing switched the app to the locale, and nothing rendered.
 *
 * @param {unknown} state - The namespaces the server sent with the page.
 * @param {"en" | "de" | "th"} locale - The page's locale.
 * @returns {Promise<string>} The words of a translator and of `bundledWords`.
 */
export async function hydrated(state, locale) {
  await hydrateNamespaces(i18n, state);
  const { t } = i18n.forLocale(locale);
  return `${t.scope(fatal)("retry", { name: "Ada" })} | ${copy[locale].title}`;
}

export { i18n };

/** What each import became. */
export const imports = { fatal, home };

// The app's side effect: an app build keeps no exports of its entry.
globalThis.bundledApp = show;
globalThis.bundledActive = showActive;
globalThis.bundledTitle = titleNow;
globalThis.bundledHydrated = hydrated;
globalThis.bundledImports = imports;
