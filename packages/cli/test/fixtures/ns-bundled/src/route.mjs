/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access -- Plain JavaScript that no tsconfig types: its imports resolve as the app runs. */
// A lazy route that imports the bundled namespace too (the entry's copy of its words), and one that
// loads.
import { bundledWords } from "@typedintl/core/namespace";
import fatal from "#locales/fatal";
import home from "#locales/home";

/**
 * The route's words.
 *
 * @param {any} i18n - The app's i18n.
 * @param {"en" | "de" | "th"} locale - The locale.
 * @returns {Promise<string>} The words.
 */
export async function show(i18n, locale) {
  const t = await i18n.forLocale(locale).loadNamespace(home);
  return `${t("title")} | ${bundledWords(fatal)[locale].retry}`;
}
