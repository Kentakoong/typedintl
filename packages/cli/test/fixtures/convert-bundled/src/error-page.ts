import { i18n } from "./i18n.js";
import en from "./locales/fatal/en.js";
import th from "./locales/fatal/th.js";

// Rendered outside the provider.
const copy: Record<"en" | "th", { readonly [K in keyof typeof en]: string }> = { en, th };

export const errorPage = (locale: "en" | "th"): string => copy[locale].title;
export const shown = (): string => i18n.intl.t.scope("checkout")("title");
