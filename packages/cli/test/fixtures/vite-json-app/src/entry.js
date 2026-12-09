// JSON catalogs: the default locale is bundled, `de` is a lazy chunk that registers its own IR.
import { createIntl } from "@typedintl/core";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import en, { home } from "./locales/en.json";

/**
 * Render the home messages in `locale`.
 *
 * @param {"en" | "de"} locale - Locale to render.
 * @returns {Promise<string>} The rendered messages.
 */
export async function render(locale) {
  const de = locale === "de" ? (await import("./locales/de.json")).default : en;
  const intl = createIntl({
    defaultLocale: locale,
    locales: { en: { home }, de },
    syntax: icuSyntax,
  });
  return [
    intl.t("home.title", { name: "Ada" }),
    intl.t("home.inbox", { count: 2 }),
    intl.t("home.plain"),
  ].join(" | ");
}
