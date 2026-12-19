import en from "./locales/fatal/en.js";
import th from "./locales/fatal/th.js";

export const globalError = (locale: "en" | "th"): string => ({ en, th } as const)[locale].retry;
