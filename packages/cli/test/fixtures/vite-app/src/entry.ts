import { createIntl } from "@typedintl/core";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import { home } from "./i18n/locales/en/home";

/** Render the home messages in `locale`; `de` is a lazy chunk with its own IR. */
export async function render(locale: "en" | "de"): Promise<string> {
  const de = locale === "de" ? (await import("./i18n/locales/de/home")).home : home;
  const intl = createIntl({
    defaultLocale: locale,
    locales: { en: { home }, de: { home: de } },
    syntax: icuSyntax,
  });
  return [
    intl.t("home.title", { name: "Ada" }),
    intl.t("home.inbox", { count: 2 }),
    intl.t("home.plain"),
  ].join(" | ");
}
