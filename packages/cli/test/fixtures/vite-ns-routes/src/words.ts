import checkout from "#locales/checkout";
import { i18n, type Locale } from "./i18n";

/** A translated line a loader builds, from a module of its own (no component). */
export const deliveryNote = (locale: Locale): string =>
  i18n.forLocale(locale).t.scope(checkout)("delivery", { days: "2" });
