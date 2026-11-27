import { checkout as enCheckout } from "./locales/en/checkout";
import { common as enCommon } from "./locales/en/common";
import { home as enHome } from "./locales/en/home";

/** The default locale is bundled inline: its type types every `t()` call. */
export const en = { common: enCommon, home: enHome, checkout: enCheckout } as const;

export const locales = ["en", "de"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale = "en" satisfies Locale;

export function toLocale(value: string | undefined): Locale | undefined {
  return locales.find((locale) => locale === value);
}
