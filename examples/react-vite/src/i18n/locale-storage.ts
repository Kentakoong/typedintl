import { intl, locales, type Locale } from "./index";

const KEY = "locale";

function isLocale(value: unknown): value is Locale {
  return locales.some((locale) => locale === value);
}

/** Stored choice, else the browser language, else the default locale. */
export function readInitialLocale(): Locale {
  try {
    const stored = localStorage.getItem(KEY);
    if (isLocale(stored)) return stored;
  } catch {
    // Storage can be blocked (private mode, disabled cookies): fall through.
  }
  const preferred = navigator.languages.map((tag) => tag.split("-")[0]).find(isLocale);
  return preferred ?? "en";
}

export function persistLocale(locale: Locale): void {
  try {
    localStorage.setItem(KEY, locale);
  } catch {
    // Not persisted; the choice still applies for this session.
  }
  document.documentElement.lang = locale;
}

/** Activate the initial locale before the first render, so the UI never flashes English. */
export function bootstrapLocale(): Promise<void> {
  const locale = readInitialLocale();
  persistLocale(locale);
  return intl.setLocale(locale);
}
