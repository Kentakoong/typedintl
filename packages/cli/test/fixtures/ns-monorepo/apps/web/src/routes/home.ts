import { i18n, type Locale } from "../i18n";

// The whole catalog's translator, reading one namespace's keys.
export function homeTitle(locale: Locale): string {
  const { t } = i18n.forLocale(locale);
  return t("pages.home.title");
}

export function aboutTitle(locale: Locale): string {
  const t = i18n.forLocale(locale).t;
  return t("pages.about.title");
}
