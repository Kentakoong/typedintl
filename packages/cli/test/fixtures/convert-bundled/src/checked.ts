import en from "./locales/fatal/en.js";
import th from "./locales/fatal/th.js";

type Locale = "en" | "th";

// Their types name the locales, which an app that augments no `Register` has none of.
const copy = { en, th } satisfies Record<Locale, { title: string }>;
const typed: Readonly<Record<Locale, { retry: string }>> = { en, th };

export const checked = (locale: Locale): string[] => [copy[locale].title, typed[locale].retry];
