import { i18n } from "./i18n.js";
import en from "./locales/notice/en.js";
import th from "./locales/notice/th.js";

// Read by name, and in a language of its own choice: no one form to take.
export const notice = (locale: string): string => (locale === "th" ? th.title : en.title);
export const scoped = i18n.intl.t.scope("checkout");
